const http = require('http');
const fs = require('fs');
const path = require('path');
const { URL } = require('url');

// Load environment variables from .env file if present
function loadEnv() {
  const envPath = path.join(__dirname, '.env');
  if (fs.existsSync(envPath)) {
    try {
      const content = fs.readFileSync(envPath, 'utf8');
      for (const line of content.split('\n')) {
        const trimmed = line.trim();
        if (!trimmed || trimmed.startsWith('#')) continue;
        const eqIdx = trimmed.indexOf('=');
        if (eqIdx !== -1) {
          const key = trimmed.slice(0, eqIdx).trim();
          let val = trimmed.slice(eqIdx + 1).trim();
          if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
            val = val.slice(1, -1);
          }
          if (process.env[key] === undefined) {
            process.env[key] = val;
          }
        }
      }
    } catch (err) {
      console.warn('Could not read .env file:', err.message);
    }
  }
}
loadEnv();

// Import database, RAG pipeline, and LLM services
const db = require('./db');
const rag = require('./rag');
const { generateOwlChemyResponse } = require('./llm');

const port = process.env.PORT || 3000;
const publicDir = path.join(__dirname, 'public');

function json(res, status, data) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
    'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS'
  });
  res.end(JSON.stringify(data));
}

function parseBody(req) {
  return new Promise((resolve, reject) => {
    let body = '';
    req.on('data', chunk => {
      body += chunk;
      // Safeguard against gigantic uploads (15MB limit)
      if (body.length > 15 * 1024 * 1024) {
        req.destroy();
        reject(new Error('Payload too large'));
      }
    });
    req.on('end', () => {
      try {
        resolve(body ? JSON.parse(body) : {});
      } catch (error) {
        reject(new Error('Invalid JSON payload'));
      }
    });
    req.on('error', reject);
  });
}

/**
 * Extract authenticated user from Authorization header (Bearer token)
 */
function getAuthUser(req) {
  const authHeader = req.headers['authorization'] || '';
  if (authHeader.startsWith('Bearer ')) {
    const token = authHeader.slice(7).trim();
    if (token) {
      const user = db.findUserByToken(token);
      if (user) return { user, token };
    }
  }
  return { user: null, token: null };
}

async function handleApi(req, res, url) {
  // CORS Preflight
  if (req.method === 'OPTIONS') {
    res.writeHead(204, {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Headers': 'Content-Type, Authorization',
      'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS'
    });
    return res.end();
  }

  const { user, token } = getAuthUser(req);

  function requireAuth() {
    if (!user) {
      json(res, 401, { error: 'Authentication required. Please sign in.' });
      return false;
    }
    return true;
  }

  // --------------------------------------------------------------------------
  // Health check
  // --------------------------------------------------------------------------
  if (req.method === 'GET' && url.pathname === '/api/health') {
    return json(res, 200, {
      ok: true,
      service: 'owlchemy-api',
      database: 'sqlite-connected',
      authenticated: !!user
    });
  }

  // --------------------------------------------------------------------------
  // User Authentication Endpoints
  // --------------------------------------------------------------------------
  
  // Register a new user
  if (req.method === 'POST' && url.pathname === '/api/auth/register') {
    const body = await parseBody(req);
    const email = String(body.email || '').trim().toLowerCase();
    const password = String(body.password || '');
    const name = String(body.name || '').trim();
    const course = String(body.course || 'Biology 101 · Spring').trim();

    if (!email || !password || !name) {
      return json(res, 400, { error: 'Name, email, and password are required' });
    }
    if (password.length < 6) {
      return json(res, 400, { error: 'Password must be at least 6 characters long' });
    }

    const existing = db.findUserByEmail(email);
    if (existing) {
      return json(res, 409, { error: 'An account with this email already exists' });
    }

    try {
      const newUser = db.createUser({ email, password, name, course });
      const authToken = db.createAuthToken(newUser.id);
      return json(res, 201, {
        ok: true,
        user: { id: newUser.id, email: newUser.email, name: newUser.name, course: newUser.course },
        token: authToken
      });
    } catch (err) {
      return json(res, 500, { error: 'Could not create user account', detail: err.message });
    }
  }

  // Log in existing user
  if (req.method === 'POST' && url.pathname === '/api/auth/login') {
    const body = await parseBody(req);
    const email = String(body.email || '').trim().toLowerCase();
    const password = String(body.password || '');

    if (!email || !password) {
      return json(res, 400, { error: 'Email and password are required' });
    }

    const userRecord = db.findUserByEmail(email);
    if (!userRecord || !db.verifyPassword(password, userRecord.password_hash)) {
      return json(res, 401, { error: 'Invalid email or password' });
    }

    const authToken = db.createAuthToken(userRecord.id);
    return json(res, 200, {
      ok: true,
      user: {
        id: userRecord.id,
        email: userRecord.email,
        name: userRecord.name,
        course: userRecord.course
      },
      token: authToken
    });
  }

  // Get current authenticated user profile
  if (req.method === 'GET' && url.pathname === '/api/auth/me') {
    if (!user) {
      return json(res, 401, { error: 'Not authenticated', user: null });
    }
    return json(res, 200, { ok: true, user });
  }

  // Log out current user
  if (req.method === 'POST' && url.pathname === '/api/auth/logout') {
    if (token) {
      db.deleteAuthToken(token);
    }
    return json(res, 200, { ok: true, message: 'Logged out successfully' });
  }

  // --------------------------------------------------------------------------
  // Study Sessions (Database-backed, Auth-required)
  // --------------------------------------------------------------------------
  if (req.method === 'GET' && url.pathname === '/api/sessions') {
    if (!requireAuth()) return;
    const sessions = db.getSessions(user.id);
    return json(res, 200, { sessions });
  }

  if (req.method === 'POST' && url.pathname === '/api/sessions') {
    if (!requireAuth()) return;
    const body = await parseBody(req);
    const title = String(body.title || 'Untitled session').trim();
    const icon = String(body.icon || '▣');
    const newSession = db.createSession({ userId: user.id, title, icon });
    return json(res, 201, { session: newSession });
  }

  // Delete study session
  if ((req.method === 'DELETE' && url.pathname === '/api/sessions') || (req.method === 'POST' && url.pathname === '/api/sessions/delete')) {
    if (!requireAuth()) return;
    const body = req.method === 'POST' ? await parseBody(req) : {};
    const sessionId = url.searchParams.get('id') || body.id;
    if (!sessionId) return json(res, 400, { error: 'Session id is required' });

    const success = db.deleteSession(sessionId, user.id);
    if (!success) {
      return json(res, 403, { error: 'Could not delete session or permission denied' });
    }
    return json(res, 200, { ok: true, message: 'Session deleted successfully' });
  }

  // --------------------------------------------------------------------------
  // Course Materials & RAG Document Ingestion (Auth-required)
  // --------------------------------------------------------------------------
  if (req.method === 'GET' && url.pathname === '/api/documents') {
    if (!requireAuth()) return;
    const documents = db.getDocuments(user.id);
    return json(res, 200, { documents });
  }

  // View chunks of a specific document
  if (req.method === 'GET' && url.pathname === '/api/documents/chunks') {
    if (!requireAuth()) return;
    const docId = url.searchParams.get('id');
    if (!docId) return json(res, 400, { error: 'Document id is required' });
    const chunks = db.getDocumentChunks(docId, user.id);
    if (chunks === null) {
      return json(res, 403, { error: 'Document not found or permission denied' });
    }
    return json(res, 200, { chunks });
  }

  // Add document by direct text or note
  if (req.method === 'POST' && url.pathname === '/api/documents') {
    if (!requireAuth()) return;
    const body = await parseBody(req);
    const name = String(body.name || 'Untitled course material').trim();
    const rawContent = String(body.content || '').trim();

    if (!rawContent) {
      return json(res, 400, { error: 'Document content is required' });
    }

    const document = db.createDocument({
      userId: user.id,
      name,
      content: rawContent,
      status: 'Ready'
    });

    return json(res, 201, {
      document,
      message: `Successfully ingested "${name}" and generated ${document.chunks} searchable passage chunks.`
    });
  }

  // Upload document file (Text, Markdown, or PDF encoded as base64 or string)
  if (req.method === 'POST' && url.pathname === '/api/documents/upload') {
    if (!requireAuth()) return;
    const body = await parseBody(req);
    const filename = String(body.filename || body.name || 'Course note.txt').trim();
    const fileData = body.fileData || body.content || '';

    let extractedText = '';
    if (body.base64) {
      const buffer = Buffer.from(fileData, 'base64');
      extractedText = rag.extractText(buffer, filename);
    } else {
      extractedText = rag.extractText(fileData, filename);
    }

    if (!extractedText || extractedText.length < 15) {
      return json(res, 400, {
        error: 'Could not extract readable text from the uploaded file. Please verify the file contains readable text.'
      });
    }

    const document = db.createDocument({
      userId: user.id,
      name: filename.replace(/\.[^/.]+$/, ''), // remove file extension for cleaner title
      content: extractedText,
      status: 'Ready'
    });

    return json(res, 201, {
      ok: true,
      document,
      message: `Extracted ${extractedText.length} characters into ${document.chunks} RAG knowledge chunks.`
    });
  }

  // Delete a document
  if ((req.method === 'DELETE' && url.pathname === '/api/documents') || (req.method === 'POST' && url.pathname === '/api/documents/delete')) {
    if (!requireAuth()) return;
    const body = req.method === 'POST' ? await parseBody(req) : {};
    const docId = url.searchParams.get('id') || body.id;
    if (!docId) return json(res, 400, { error: 'Document id is required' });

    const success = db.deleteDocument(docId, user.id);
    if (!success) {
      return json(res, 403, { error: 'Could not delete document or permission denied' });
    }
    return json(res, 200, { ok: true, message: 'Document and its chunks deleted successfully' });
  }

  // --------------------------------------------------------------------------
  // Progress Snapshot (Database-backed, Auth-required)
  // --------------------------------------------------------------------------
  if (req.method === 'GET' && url.pathname === '/api/progress') {
    if (!requireAuth()) return;
    const progress = db.getProgress(user.id);
    return json(res, 200, progress);
  }

  // --------------------------------------------------------------------------
  // Quizzes & quiz attempts (Auth-required)
  // --------------------------------------------------------------------------
  if (req.method === 'GET' && url.pathname === '/api/quizzes') {
    if (!requireAuth()) return;
    const quizId = url.searchParams.get('id');
    if (quizId) {
      const quiz = db.getQuiz(quizId, user.id);
      if (!quiz) return json(res, 404, { error: 'Quiz not found' });
      return json(res, 200, { quiz });
    }
    return json(res, 200, { quizzes: db.getQuizzes(user.id) });
  }

  if (req.method === 'POST' && url.pathname === '/api/quizzes/submit') {
    if (!requireAuth()) return;
    const body = await parseBody(req);
    const quizId = String(body.quizId || '');
    if (!quizId || !body.answers || typeof body.answers !== 'object') {
      return json(res, 400, { error: 'quizId and answers are required' });
    }
    const result = db.submitQuiz({ quizId, userId: user.id, answers: body.answers });
    if (!result) return json(res, 404, { error: 'Quiz not found' });
    return json(res, 200, { result });
  }

  // --------------------------------------------------------------------------
  // Chat History (Auth-required & session-owner-verified)
  // --------------------------------------------------------------------------
  if (req.method === 'GET' && url.pathname === '/api/chat/history') {
    if (!requireAuth()) return;
    const sessionId = url.searchParams.get('sessionId') || null;
    if (sessionId) {
      const ownedSession = db.getSessionById(sessionId, user.id);
      if (!ownedSession) {
        return json(res, 403, { error: 'Session not found or permission denied', messages: [] });
      }
    }
    const messages = db.getChatHistory(sessionId, user.id);
    return json(res, 200, { messages });
  }

  // --------------------------------------------------------------------------
  // Chat Endpoint — LLM Generation with Retrieved Passages (Auth-required)
  // --------------------------------------------------------------------------
  if (req.method === 'POST' && url.pathname === '/api/chat') {
    if (!requireAuth()) return;
    const body = await parseBody(req);
    const prompt = String(body.message || '').trim();
    const requestedSessionId = body.sessionId || null;

    if (!prompt) {
      return json(res, 400, { error: 'message is required' });
    }

    // Verify requested session belongs to the authenticated user; otherwise resolve/create one for this user
    let activeSessionId = null;
    if (requestedSessionId) {
      const ownedSession = db.getSessionById(requestedSessionId, user.id);
      if (ownedSession) {
        activeSessionId = ownedSession.id;
      }
    }

    if (!activeSessionId) {
      const userSessions = db.getSessions(user.id);
      if (userSessions && userSessions.length > 0) {
        activeSessionId = userSessions[0].id;
      } else {
        const newSession = db.createSession({
          userId: user.id,
          title: prompt.slice(0, 30) + (prompt.length > 30 ? '...' : '')
        });
        activeSessionId = newSession.id;
      }
    }

    // 1. Retrieve relevant passages from the RAG chunks database
    const retrievedPassages = db.retrievePassages(prompt, user.id, 3);

    // 2. Fetch recent conversation history for this study session
    const conversationHistory = db.getChatHistory(activeSessionId, user.id);

    // 3. Save student question to chat history
    db.saveChatMessage({
      sessionId: activeSessionId,
      userId: user.id,
      role: 'user',
      content: prompt
    });

    // 4. Generate answer via configured LLM provider
    const llmResponse = await generateOwlChemyResponse({
      message: prompt,
      retrievedPassages,
      conversationHistory
    });

    // 5. Save assistant reply to chat history
    db.saveChatMessage({
      sessionId: activeSessionId,
      userId: user.id,
      role: 'assistant',
      content: llmResponse.answer,
      citations: llmResponse.citations
    });

    // 6. Track student activity in database
    db.incrementUserQuestions(user.id);

    return json(res, 200, {
      ...llmResponse,
      sessionId: activeSessionId
    });
  }

  return json(res, 404, { error: 'Not found' });
}

function serveStatic(req, res, url) {
  const requested = url.pathname === '/' ? '/index.html' : url.pathname;
  const filePath = path.normalize(path.join(publicDir, requested));
  if (!filePath.startsWith(publicDir)) return json(res, 403, { error: 'Forbidden' });
  fs.readFile(filePath, (error, content) => {
    if (error) return json(res, 404, { error: 'Not found' });
    const types = {
      '.html': 'text/html',
      '.css': 'text/css',
      '.js': 'text/javascript',
      '.svg': 'image/svg+xml',
      '.json': 'application/json'
    };
    res.writeHead(200, { 'Content-Type': `${types[path.extname(filePath)] || 'application/octet-stream'}; charset=utf-8` });
    res.end(content);
  });
}

http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);
  try {
    if (url.pathname.startsWith('/api/')) {
      return await handleApi(req, res, url);
    }
    serveStatic(req, res, url);
  } catch (error) {
    console.error('API Error:', error);
    json(res, 500, { error: 'Unexpected server error', detail: error.message });
  }
}).listen(port, () => {
  console.log(`OwlChemy server running at http://localhost:${port}`);
  console.log(`Database connected via SQLite (${db.dbPath})`);
});
