import 'dotenv/config';
import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { createServer as createViteServer } from 'vite';

const PORT = Number(process.env.PORT || 3000);
const DATA_DIR = path.resolve(process.cwd(), 'data');
const STORE_PATH = path.join(DATA_DIR, 'store.json');
const SUPPORTED_EXTENSIONS = new Set(['.txt', '.md', '.html']);

function createSeedStore() {
  const now = new Date();
  const minsAgo = (m) => new Date(now.getTime() - m * 60_000).toISOString();

  const users = [
    {
      id: 'user-rita',
      name: 'Rita Kharel',
      email: 'ritakharel807@gmail.com',
      roleTitle: 'Product Lead',
    },
    {
      id: 'user-maya',
      name: 'Maya Chen',
      email: 'maya.chen@folio.app',
      roleTitle: 'Staff Engineer',
    },
    {
      id: 'user-liam',
      name: 'Liam Patel',
      email: 'liam.patel@folio.app',
      roleTitle: 'Design Director',
    },
    {
      id: 'user-sofia',
      name: 'Sofia Rossi',
      email: 'sofia.rossi@folio.app',
      roleTitle: 'Operations',
    },
  ];

  const documents = [
    {
      id: 'doc-q4-roadmap',
      title: 'Q4 Product Architecture & Release Plan',
      content:
        '<h1>Q4 Release Priorities</h1>' +
        '<p>This document outlines the core engineering and design deliverables for our upcoming release window. Keep updates concise so reviewers can scan status quickly.</p>' +
        '<h2>1. Core Editing Experience</h2>' +
        '<ul><li><strong>Rich-text formatting:</strong> Support bold, italic, underline, structural headings, and ordered or unordered lists.</li><li><strong>File ingestion:</strong> Convert uploaded <u>Markdown</u> and plain-text notes directly into editable drafts.</li></ul>' +
        '<h2>2. Collaboration Milestones</h2>' +
        '<ol><li>Finalize role-based document sharing between workspace members.</li><li>Verify persistent file-backed storage across server restarts.</li><li>Complete accessibility review for keyboard navigation.</li></ol>',
      ownerId: 'user-rita',
      ownerName: 'Rita Kharel',
      ownerEmail: 'ritakharel807@gmail.com',
      shares: [
        {
          userId: 'user-maya',
          name: 'Maya Chen',
          email: 'maya.chen@folio.app',
          role: 'editor',
          sharedAt: minsAgo(45),
        },
        {
          userId: 'user-liam',
          name: 'Liam Patel',
          email: 'liam.patel@folio.app',
          role: 'viewer',
          sharedAt: minsAgo(30),
        },
      ],
      sourceFileName: null,
      createdAt: minsAgo(180),
      updatedAt: minsAgo(12),
    },
    {
      id: 'doc-design-notes',
      title: 'Editorial Typography & Spacing Notes',
      content:
        '<h2>Layout Principles</h2>' +
        '<p>Our workspace prioritizes <strong>calm readability</strong> and clear visual hierarchy over decorative chrome. Line lengths stay constrained around 68 characters for comfortable long-form drafting.</p>' +
        '<h3>Checklist for Reviews</h3>' +
        '<ul><li>Verify heading scale contrast between H1, H2, and body paragraphs.</li><li>Keep metadata unboxed and scannable with subtle separators.</li></ul>',
      ownerId: 'user-liam',
      ownerName: 'Liam Patel',
      ownerEmail: 'liam.patel@folio.app',
      shares: [
        {
          userId: 'user-rita',
          name: 'Rita Kharel',
          email: 'ritakharel807@gmail.com',
          role: 'editor',
          sharedAt: minsAgo(90),
        },
      ],
      sourceFileName: null,
      createdAt: minsAgo(240),
      updatedAt: minsAgo(55),
    },
    {
      id: 'doc-ops-runbook',
      title: 'Incident Triage & Escalation Runbook',
      content:
        '<h1>On-Call Triage Protocol</h1>' +
        '<p>Use this runbook when investigating elevated API latency or persistence errors during production hours.</p>' +
        '<ol><li>Inspect recent deployment logs and confirm storage write permissions.</li><li>Verify read/write round-trips against the document API.</li><li>Post an incident summary to the engineering channel within 15 minutes.</li></ol>',
      ownerId: 'user-maya',
      ownerName: 'Maya Chen',
      ownerEmail: 'maya.chen@folio.app',
      shares: [
        {
          userId: 'user-rita',
          name: 'Rita Kharel',
          email: 'ritakharel807@gmail.com',
          role: 'viewer',
          sharedAt: minsAgo(120),
        },
      ],
      sourceFileName: 'triage-runbook.md',
      createdAt: minsAgo(360),
      updatedAt: minsAgo(110),
    },
  ];

  return { users, documents };
}

function ensureStore() {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
  if (!fs.existsSync(STORE_PATH)) {
    const seeded = createSeedStore();
    fs.writeFileSync(STORE_PATH, JSON.stringify(seeded, null, 2), 'utf-8');
    return seeded;
  }
  try {
    const raw = fs.readFileSync(STORE_PATH, 'utf-8');
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed.users) || !Array.isArray(parsed.documents)) {
      throw new Error('Invalid store format');
    }
    return parsed;
  } catch {
    const seeded = createSeedStore();
    fs.writeFileSync(STORE_PATH, JSON.stringify(seeded, null, 2), 'utf-8');
    return seeded;
  }
}

function writeStore(store) {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
  const tmpPath = `${STORE_PATH}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(store, null, 2), 'utf-8');
  fs.renameSync(tmpPath, STORE_PATH);
}

function escapeHtml(text) {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function sanitizeHtml(html) {
  return html
    .replace(/<\s*(script|style|iframe|object|embed|link|meta)[^>]*>[\s\S]*?<\s*\/\s*\1\s*>/gi, '')
    .replace(/<\s*(script|style|iframe|object|embed|link|meta)[^>]*\/?\s*>/gi, '')
    .replace(/\son[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '')
    .replace(/javascript\s*:/gi, '');
}

function formatInlineMarkdown(line) {
  let escaped = escapeHtml(line);
  escaped = escaped.replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>');
  escaped = escaped.replace(/__(.+?)__/g, '<u>$1</u>');
  escaped = escaped.replace(/\*(.+?)\*/g, '<em>$1</em>');
  escaped = escaped.replace(/_(.+?)_/g, '<em>$1</em>');
  return escaped;
}

function markdownToHtml(markdown) {
  const lines = markdown.replace(/\r\n/g, '\n').split('\n');
  const htmlParts = [];
  let inUl = false;
  let inOl = false;

  const closeLists = () => {
    if (inUl) {
      htmlParts.push('</ul>');
      inUl = false;
    }
    if (inOl) {
      htmlParts.push('</ol>');
      inOl = false;
    }
  };

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) {
      closeLists();
      continue;
    }

    if (line.startsWith('### ')) {
      closeLists();
      htmlParts.push(`<h3>${formatInlineMarkdown(line.slice(4))}</h3>`);
      continue;
    }
    if (line.startsWith('## ')) {
      closeLists();
      htmlParts.push(`<h2>${formatInlineMarkdown(line.slice(3))}</h2>`);
      continue;
    }
    if (line.startsWith('# ')) {
      closeLists();
      htmlParts.push(`<h1>${formatInlineMarkdown(line.slice(2))}</h1>`);
      continue;
    }
    if (line.startsWith('> ')) {
      closeLists();
      htmlParts.push(`<blockquote>${formatInlineMarkdown(line.slice(2))}</blockquote>`);
      continue;
    }
    if (/^[-*]\s+/.test(line)) {
      if (inOl) {
        htmlParts.push('</ol>');
        inOl = false;
      }
      if (!inUl) {
        htmlParts.push('<ul>');
        inUl = true;
      }
      htmlParts.push(`<li>${formatInlineMarkdown(line.replace(/^[-*]\s+/, ''))}</li>`);
      continue;
    }
    if (/^\d+\.\s+/.test(line)) {
      if (inUl) {
        htmlParts.push('</ul>');
        inUl = false;
      }
      if (!inOl) {
        htmlParts.push('<ol>');
        inOl = true;
      }
      htmlParts.push(`<li>${formatInlineMarkdown(line.replace(/^\d+\.\s+/, ''))}</li>`);
      continue;
    }

    closeLists();
    htmlParts.push(`<p>${formatInlineMarkdown(line)}</p>`);
  }

  closeLists();
  return htmlParts.join('') || '<p></p>';
}

function plainTextToHtml(text) {
  const blocks = text
    .replace(/\r\n/g, '\n')
    .split(/\n{2,}/)
    .map((block) => block.trim())
    .filter(Boolean);

  if (blocks.length === 0) {
    return '<p></p>';
  }

  return blocks
    .map((block) => `<p>${escapeHtml(block).replace(/\n/g, '<br />')}</p>`)
    .join('');
}

function convertUploadedFileToHtml(fileName, rawContent) {
  const ext = path.extname(fileName).toLowerCase();
  if (ext === '.md') {
    return markdownToHtml(rawContent);
  }
  if (ext === '.html') {
    const bodyMatch = rawContent.match(/<body[^>]*>([\s\S]*?)<\/body>/i);
    const extracted = bodyMatch ? bodyMatch[1] : rawContent;
    const cleaned = sanitizeHtml(extracted).trim();
    return cleaned || '<p></p>';
  }
  return plainTextToHtml(rawContent);
}

function canEditDocument(doc, userId) {
  if (doc.ownerId === userId) return true;
  const share = doc.shares.find((s) => s.userId === userId);
  return share?.role === 'editor';
}

function canViewDocument(doc, userId) {
  if (doc.ownerId === userId) return true;
  return doc.shares.some((s) => s.userId === userId);
}

async function startServer() {
  ensureStore();
  const app = express();
  app.use(express.json({ limit: '2mb' }));

  app.get('/api/users', (_req, res) => {
    const store = ensureStore();
    res.json({ users: store.users });
  });

  app.get('/api/documents', (req, res) => {
    const userId = String(req.query.userId || '').trim();
    const store = ensureStore();
    if (!userId || !store.users.some((u) => u.id === userId)) {
      res.status(400).json({ error: 'Valid userId query parameter is required.' });
      return;
    }

    const visibleDocs = store.documents
      .filter((doc) => canViewDocument(doc, userId))
      .sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime());

    res.json({ documents: visibleDocs });
  });

  app.post('/api/documents', (req, res) => {
    const { userId, title, content } = req.body || {};

    const store = ensureStore();
    const owner = store.users.find((u) => u.id === userId);
    if (!owner) {
      res.status(400).json({ error: 'Valid user account is required to create a document.' });
      return;
    }

    const now = new Date().toISOString();
    const doc = {
      id: `doc-${crypto.randomUUID().slice(0, 8)}`,
      title: String(title || '').trim() || 'Untitled Document',
      content: typeof content === 'string' && content.trim() ? sanitizeHtml(content) : '<p></p>',
      ownerId: owner.id,
      ownerName: owner.name,
      ownerEmail: owner.email,
      shares: [],
      sourceFileName: null,
      createdAt: now,
      updatedAt: now,
    };

    store.documents.unshift(doc);
    writeStore(store);
    res.status(201).json({ document: doc });
  });

  app.patch('/api/documents/:id', (req, res) => {
    const { id } = req.params;
    const { userId, title, content } = req.body || {};

    const store = ensureStore();
    const doc = store.documents.find((d) => d.id === id);
    if (!doc) {
      res.status(404).json({ error: 'Document not found.' });
      return;
    }
    if (!userId || !canEditDocument(doc, userId)) {
      res.status(403).json({ error: 'You do not have edit permission for this document.' });
      return;
    }

    if (typeof title === 'string') {
      doc.title = title.trim() || 'Untitled Document';
    }
    if (typeof content === 'string') {
      doc.content = sanitizeHtml(content);
    }
    doc.updatedAt = new Date().toISOString();

    writeStore(store);
    res.json({ document: doc });
  });

  app.delete('/api/documents/:id', (req, res) => {
    const { id } = req.params;
    const userId = String(req.query.userId || req.body?.userId || '').trim();

    const store = ensureStore();
    const docIndex = store.documents.findIndex((d) => d.id === id);
    if (docIndex === -1) {
      res.status(404).json({ error: 'Document not found.' });
      return;
    }
    if (store.documents[docIndex].ownerId !== userId) {
      res.status(403).json({ error: 'Only the document owner can delete this document.' });
      return;
    }

    store.documents.splice(docIndex, 1);
    writeStore(store);
    res.json({ deletedId: id });
  });

  app.post('/api/documents/:id/shares', (req, res) => {
    const { id } = req.params;
    const { ownerId, targetEmail, role } = req.body || {};

    const store = ensureStore();
    const doc = store.documents.find((d) => d.id === id);
    if (!doc) {
      res.status(404).json({ error: 'Document not found.' });
      return;
    }
    if (doc.ownerId !== ownerId) {
      res.status(403).json({ error: 'Only the document owner can manage sharing.' });
      return;
    }

    const normalizedEmail = String(targetEmail || '').trim().toLowerCase();
    const targetUser = store.users.find((u) => u.email.toLowerCase() === normalizedEmail);
    if (!targetUser) {
      res.status(404).json({ error: 'No workspace user found with that email address.' });
      return;
    }
    if (targetUser.id === doc.ownerId) {
      res.status(400).json({ error: 'The document owner already has full access.' });
      return;
    }

    const normalizedRole = role === 'editor' ? 'editor' : 'viewer';
    const existingShare = doc.shares.find((s) => s.userId === targetUser.id);
    if (existingShare) {
      existingShare.role = normalizedRole;
      existingShare.sharedAt = new Date().toISOString();
    } else {
      doc.shares.push({
        userId: targetUser.id,
        name: targetUser.name,
        email: targetUser.email,
        role: normalizedRole,
        sharedAt: new Date().toISOString(),
      });
    }
    doc.updatedAt = new Date().toISOString();

    writeStore(store);
    res.json({ document: doc });
  });

  app.delete('/api/documents/:id/shares/:targetUserId', (req, res) => {
    const { id, targetUserId } = req.params;
    const ownerId = String(req.query.ownerId || '').trim();

    const store = ensureStore();
    const doc = store.documents.find((d) => d.id === id);
    if (!doc) {
      res.status(404).json({ error: 'Document not found.' });
      return;
    }
    if (doc.ownerId !== ownerId) {
      res.status(403).json({ error: 'Only the document owner can revoke access.' });
      return;
    }

    doc.shares = doc.shares.filter((s) => s.userId !== targetUserId);
    doc.updatedAt = new Date().toISOString();
    writeStore(store);
    res.json({ document: doc });
  });

  app.post('/api/documents/import', (req, res) => {
    const { userId, fileName, rawContent, targetDocumentId, mode } = req.body || {};

    const store = ensureStore();
    const user = store.users.find((u) => u.id === userId);
    if (!user) {
      res.status(400).json({ error: 'Valid user account is required.' });
      return;
    }
    if (!fileName || typeof rawContent !== 'string') {
      res.status(400).json({ error: 'File name and file content are required.' });
      return;
    }

    const ext = path.extname(fileName).toLowerCase();
    if (!SUPPORTED_EXTENSIONS.has(ext)) {
      res.status(400).json({
        error: `Unsupported file type "${ext || 'unknown'}". Supported formats: .txt, .md, .html.`,
      });
      return;
    }

    const convertedHtml = convertUploadedFileToHtml(fileName, rawContent);
    const now = new Date().toISOString();

    if (mode === 'append' || mode === 'replace') {
      const targetDoc = store.documents.find((d) => d.id === targetDocumentId);
      if (!targetDoc) {
        res.status(404).json({ error: 'Target document not found.' });
        return;
      }
      if (!canEditDocument(targetDoc, user.id)) {
        res.status(403).json({ error: 'You do not have permission to edit this document.' });
        return;
      }

      targetDoc.content =
        mode === 'replace' ? convertedHtml : `${targetDoc.content || ''}${convertedHtml}`;
      targetDoc.sourceFileName = fileName;
      targetDoc.updatedAt = now;
      writeStore(store);
      res.json({ document: targetDoc });
      return;
    }

    const baseTitle = path.basename(fileName, ext).replace(/[-_]+/g, ' ').trim();
    const newDoc = {
      id: `doc-${crypto.randomUUID().slice(0, 8)}`,
      title: baseTitle || 'Imported Document',
      content: convertedHtml,
      ownerId: user.id,
      ownerName: user.name,
      ownerEmail: user.email,
      shares: [],
      sourceFileName: fileName,
      createdAt: now,
      updatedAt: now,
    };

    store.documents.unshift(newDoc);
    writeStore(store);
    res.status(201).json({ document: newDoc });
  });

  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'API endpoint not found.' });
  });

  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Folio server running at http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start Folio server:', err);
  process.exit(1);
});
