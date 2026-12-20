const app = document.getElementById('app');
const $ = id => document.getElementById(id);

/* ---------- backend (Supabase) ---------- */
const CFG = window.CONFIG || {};
const CONFIGURED = !!(CFG.SUPABASE_URL && !CFG.SUPABASE_URL.includes('YOUR-PROJECT') && window.supabase);
const sb = CONFIGURED ? window.supabase.createClient(CFG.SUPABASE_URL, CFG.SUPABASE_ANON_KEY) : null;
let session = null; // only ever set when Supabase is configured, so isAdmin() also implies a backend
// UI gate only — the real protection is Row Level Security in supabase/schema.sql
const isAdmin = () => !!session && session.user.email?.toLowerCase() === (CFG.ADMIN_EMAIL || '').toLowerCase();

const DEMO_POSTS = [{
  id: 'hello-world', title: 'Hello, world — why I started this blog', tag: 'life', date: '2026-10-25', cover: '', images: {},
  md: `I'm Amanda, a software engineer who loves the quiet, behind-the-scenes side of software: APIs, databases, queues and everything that makes an app feel fast and reliable.

This space is where I'll write down what I learn, so future me (and maybe you) can find it later.

## What to expect

Notes on **backend engineering**, small project write-ups, and the occasional reflection on working as an engineer.

> Write it down, or you will learn it twice.`
}];

/** Logs the error, tells the user, and returns false so callers can `return reportFailure(...)`. */
const reportFailure = (err, msg) => { console.error(err); alert(msg || 'Something went wrong: ' + (err.message || err)); return false; };

async function succeeded(query) {
  const { error } = await query;
  return error ? reportFailure(error) : true;
}

async function loadList(query, what) {
  const { data, error } = await query;
  if (error) { reportFailure(error, `Could not load ${what}: ` + error.message); return []; }
  return data;
}

async function loadOne(query) {
  const { data } = await query;
  return data;
}

const toSongRow = song => ({
  id: 1, title: song.title, artist: song.artist, note: song.note, url: song.url,
  lyrics: song.lyrics, credit_name: song.creditName, credit_url: song.creditUrl,
  updated_at: new Date().toISOString()
});

const api = {
  async posts() {
    if (!sb) return DEMO_POSTS;
    return loadList(sb.from('posts').select('*').order('date', { ascending: false }).order('created_at', { ascending: false }), 'posts');
  },
  async post(id) {
    if (!sb) return DEMO_POSTS.find(p => p.id === id);
    return loadOne(sb.from('posts').select('*').eq('id', id).maybeSingle());
  },
  savePost: post => succeeded(sb.from('posts').upsert(post)),
  deletePost: id => succeeded(sb.from('posts').delete().eq('id', id)),

  async study() {
    if (!sb) return [];
    return loadList(sb.from('study').select('*').order('date', { ascending: false }).order('id', { ascending: false }), 'study log');
  },
  addStudy: entry => succeeded(sb.from('study').insert(entry)),
  updateStudy: (id, entry) => succeeded(sb.from('study').update(entry).eq('id', id)),
  deleteStudy: id => succeeded(sb.from('study').delete().eq('id', id)),

  async projects() {
    if (!sb) return [];
    return loadList(sb.from('projects').select('*').order('created_at', { ascending: false }), 'projects');
  },
  async project(id) {
    if (!sb) return null;
    return loadOne(sb.from('projects').select('*').eq('id', id).maybeSingle());
  },
  saveProject({ id, ...fields }) {
    const table = sb.from('projects');
    return succeeded(id ? table.update(fields).eq('id', id) : table.insert(fields));
  },
  deleteProject: id => succeeded(sb.from('projects').delete().eq('id', id)),

  async song() {
    const fallback = normalizeSong(CFG.SONG || {});
    if (!sb) return fallback;
    const { data, error } = await sb.from('song').select('*').eq('id', 1).maybeSingle();
    if (error) { console.error(error); return fallback; }
    return data && data.title ? normalizeSong(data) : fallback;
  },
  saveSong: song => succeeded(sb.from('song').upsert(toSongRow(song))),

  async upload(file) {
    const blob = await resizeToJpeg(file);
    const path = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}.jpg`;
    const { error } = await sb.storage.from('images').upload(path, blob, { contentType: 'image/jpeg' });
    if (error) { reportFailure(error, 'Upload failed: ' + error.message); return null; }
    return sb.storage.from('images').getPublicUrl(path).data.publicUrl;
  }
};

function resizeToJpeg(file, maxSide = 1400) {
  return new Promise(resolve => {
    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        const scale = Math.min(1, maxSide / Math.max(img.width, img.height));
        const canvas = document.createElement('canvas');
        canvas.width = img.width * scale;
        canvas.height = img.height * scale;
        canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
        canvas.toBlob(resolve, 'image/jpeg', 0.82);
      };
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
  });
}

/* ---------- helpers ---------- */
const HTML_ENTITIES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => HTML_ENTITIES[c]);
const safeUrl = u => /^(https?:|mailto:|#)/i.test(String(u || '').trim()) ? String(u).trim() : '';
const looksLikeBareDomain = u => /^[\w.-]+\.[a-z]{2,}(\/|$|\?|#)/i.test(u);
// add https:// when the user typed a bare domain like github.com/foo
const normUrl = raw => {
  const u = String(raw || '').trim();
  if (!u) return '';
  return safeUrl(u) || (looksLikeBareDomain(u) ? 'https://' + u : '');
};
const parseLinks = text => text.split(/[\s,]+/).map(normUrl).filter(Boolean);

// accepts a DB row, an already-normalized song, or the CONFIG.SONG shape
const normalizeSong = s => s && s.title ? {
  title: s.title || '',
  artist: s.artist || '',
  note: s.note || '',
  url: s.url || '',
  lyrics: s.lyrics || '',
  creditName: s.credit_name ?? s.creditName ?? s.lyricsCredit?.name ?? '',
  creditUrl: s.credit_url ?? s.creditUrl ?? s.lyricsCredit?.url ?? ''
} : null;
const songOrDefault = song => normalizeSong(song) || normalizeSong(CFG.SONG || {});

// date-only strings are parsed as local midnight, not UTC
const formatDate = d => new Date(d + (String(d).length === 10 ? 'T00:00:00' : '')).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
const stripMarkdown = md => md.replace(/```[\s\S]*?```/g, '').replace(/!\[[^\]]*\]\([^)]*\)/g, '').replace(/\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/^[#>\-*\d.\s]+/gm, '').replace(/[*_`]/g, '');
const truncate = (text, max) => text.length > max ? text.slice(0, max) + '…' : text;
const excerpt = post => truncate(stripMarkdown(post.md).trim().replace(/\s+/g, ' '), 120);
const WORDS_PER_MINUTE = 200;
const readTime = post => Math.max(1, Math.round(stripMarkdown(post.md).split(/\s+/).length / WORDS_PER_MINUTE));
const localDateKey = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const today = () => localDateKey(new Date());
const daysAgo = n => { const d = new Date(); d.setDate(d.getDate() - n); return d; };
const slugify = text => text.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

/* ---------- tiny markdown renderer ---------- */
function renderMarkdown(src, images = {}) {
  const codeBlocks = [];
  src = src.replace(/```\w*\n([\s\S]*?)```/g, (m, code) => { codeBlocks.push(code); return `\n\n@@CODE${codeBlocks.length - 1}@@\n\n`; });
  src = esc(src);
  const resolveUrl = u => {
    const m = u.match(/^img:(\w+)$/);
    if (m) return images[m[1]] || '';
    return /^(https?:|mailto:|#)/.test(u) ? u : '';
  };
  const inline = s => s.split(/(`[^`]+`)/).map(part => {
    if (/^`[^`]+`$/.test(part)) return `<code>${part.slice(1, -1)}</code>`;
    return part
      .replace(/!\[([^\]]*)\]\(([^)\s]+)\)/g, (m, alt, u) => `<img src="${resolveUrl(u)}" alt="${alt}">`)
      .replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (m, text, u) => `<a href="${resolveUrl(u)}" target="_blank" rel="noopener">${text}</a>`)
      .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
      .replace(/(^|[\s(])\*([^*\n]+)\*/g, '$1<em>$2</em>')
      .replace(/~~([^~]+)~~/g, '<del>$1</del>');
  }).join('');
  const listItems = (block, marker) => block.split('\n').map(l => `<li>${inline(l.replace(marker, ''))}</li>`).join('');
  const renderBlock = block => {
    block = block.replace(/^\n+|\n+$/g, '');
    if (!block.trim()) return '';
    let m;
    if ((m = block.match(/^@@CODE(\d+)@@$/))) return `<pre><code>${esc(codeBlocks[m[1]]).replace(/\n$/, '')}</code></pre>`;
    if ((m = block.match(/^(#{1,3})\s+(.*)$/))) return `<h${m[1].length + 1}>${inline(m[2])}</h${m[1].length + 1}>`;
    if (/^(-{3,}|\*{3,})$/.test(block.trim())) return '<hr>';
    if (/^&gt;\s?/.test(block)) return `<blockquote>${inline(block.split('\n').map(l => l.replace(/^&gt;\s?/, '')).join('<br>'))}</blockquote>`;
    if (/^[-*]\s+/.test(block)) return `<ul>${listItems(block, /^[-*]\s+/)}</ul>`;
    if (/^\d+\.\s+/.test(block)) return `<ol>${listItems(block, /^\d+\.\s+/)}</ol>`;
    if ((m = block.match(/^!\[([^\]]*)\]\(([^)\s]+)\)$/))) return `<figure><img src="${resolveUrl(m[2])}" alt="${m[1]}">${m[1] ? `<figcaption>${m[1]}</figcaption>` : ''}</figure>`;
    return `<p>${inline(block.replace(/\n/g, '<br>'))}</p>`;
  };
  return src.split(/\n{2,}/).map(renderBlock).join('\n');
}

/* ---------- shared pieces ---------- */
const divider = `<div class="divider"><svg viewBox="0 0 600 10" preserveAspectRatio="none"><path d="M0 5 C100 0 200 10 300 5 S500 0 600 6" stroke="url(#gBP)" stroke-width="5" fill="none" stroke-linecap="round" filter="url(#rough2)"/></svg></div>`;
const notConfigured = `<div class="card notice">Backend isn't connected yet — showing demo content. Follow <b>README.md</b> to connect Supabase.</div>`;
const configNotice = () => CONFIGURED ? '' : notConfigured;
const needAdmin = `<div class="empty">this page is for the site owner. <a href="#/admin" style="text-decoration:underline">sign in</a></div>`;
const emptyState = text => `<div class="empty">${text}</div>`;
const notFound = (what, backHref, backLabel) => emptyState(`${what} not found. <a href="${backHref}" style="text-decoration:underline">back to ${backLabel}</a>`);

const tagBadge = tag => tag ? `<span class="tag">${esc(tag)}</span>` : '';
const imagePreview = (url, maxHeight) => url ? `<img src="${esc(url)}" style="max-height:${maxHeight}px;border-radius:12px;margin-top:8px" alt="">` : '';
const hostOf = u => { try { return new URL(u).hostname.replace(/^www\./, ''); } catch { return u; } };

// older rows have a single `link`; newer ones a `links` array
const linksOf = item => {
  const links = Array.isArray(item.links) ? item.links : [];
  const all = item.link ? [item.link, ...links] : links;
  return [...new Set(all.map(normUrl).filter(Boolean))];
};
const linkBadges = urls => urls.length ? `<div class="link-badges">${urls.map(u => `<a class="link-badge" href="${esc(u)}" target="_blank" rel="noopener">${esc(hostOf(u))} ↗</a>`).join('')}</div>` : '';
const techBadges = tech => Array.isArray(tech) && tech.length ? `<div class="link-badges">${tech.map(x => `<span class="tech-badge">${esc(x)}</span>`).join('')}</div>` : '';

const sectionHeader = (tag, title, subtitle, action = '') => `
    <div class="row"><div><${tag} class="sec-title">${title}</${tag}><p class="sec-sub">${subtitle}</p></div>
    ${action}</div>`;

/** Disables the button and shows "saving…" while `save` runs; restores it if saving failed. */
async function withSavingState(button, save) {
  const label = button.textContent;
  button.disabled = true;
  button.textContent = 'saving…';
  const ok = await save();
  if (!ok) { button.disabled = false; button.textContent = label; }
  return ok;
}

/** Uploads the picked image and hands its public URL to `onUploaded`. */
function bindImageUpload(input, onUploaded) {
  input.onchange = async () => {
    const file = input.files[0];
    input.value = '';
    if (!file) return;
    const url = await api.upload(file);
    if (url) onUploaded(url);
  };
}

/** Fills each input from draft[key] and keeps draft[key] in sync as the user types. */
function bindFields(draft, fieldsById) {
  Object.entries(fieldsById).forEach(([id, key]) => {
    $(id).value = draft[key] || '';
    $(id).oninput = e => draft[key] = e.target.value;
  });
}

/* ---------- blog ---------- */
const postMeta = p => `${tagBadge(p.tag)}${formatDate(p.date)} · ${readTime(p)} min read`;

const postCard = p => `
<article class="card post-card fade" onclick="location.hash='#/post/${esc(p.id)}'" id="post-${esc(p.id)}">
  ${p.cover ? `<img class="thumb" src="${esc(p.cover)}" alt="">` : `<div class="thumb"></div>`}
  <div class="body">
    <div class="meta">${postMeta(p)}</div>
    <h3>${esc(p.title)}</h3>
    <p>${esc(excerpt(p))}</p>
  </div>
</article>`;

const postGrid = posts => posts.length ? `<div class="grid">${posts.map(postCard).join('')}</div>` : emptyState('no posts yet ✿');

function blogPage(posts) {
  return `
  <section class="block fade">
    ${configNotice()}
    ${sectionHeader('h1', '<span class="brush blue">blog</span>', 'notes, learnings & tutorials',
      isAdmin() ? '<a class="btn primary small" href="#/write" id="write-btn">+ write a post</a>' : '')}
    ${postGrid(posts)}
  </section>`;
}

function postPage(p) {
  if (!p) return notFound('post', '#/blog', 'blog');
  return `
  <article class="article fade">
    <a class="back" href="#/blog" id="back-blog">← back to blog</a>
    <h1>${esc(p.title)}</h1>
    <div class="meta">${postMeta(p)}</div>
    ${p.cover ? `<img class="cover" src="${esc(p.cover)}" alt="">` : ''}
    <div class="content">${renderMarkdown(p.md, p.images)}</div>
    ${divider}
    ${isAdmin() ? `<div class="cta"><a class="btn small" href="#/edit/${esc(p.id)}" id="edit-btn">edit</a>
    <button class="btn small danger" id="delete-btn" onclick="confirmDeletePost('${esc(p.id)}')">delete</button></div>` : ''}
  </article>`;
}

/* ---------- post editor (admin only) ---------- */
let postDraft = null;

function postEditor(existing) {
  postDraft = existing ? structuredClone(existing) :
    { id: '', title: '', tag: '', date: today(), cover: '', md: '', images: {} };
  postDraft._isNew = !existing;
  return `
  <div class="editor fade">
    <h1 class="sec-title"><span class="brush">${existing ? 'edit post' : 'new post'}</span></h1>
    <label for="f-title">title</label><input type="text" id="f-title" placeholder="An interesting title" />
    <div class="frow2">
      <div><label for="f-tag">tag</label><input type="text" id="f-tag" placeholder="backend, life…" /></div>
      <div><label for="f-date">date</label><input type="text" id="f-date" placeholder="YYYY-MM-DD" /></div>
    </div>
    <label>cover photo (optional)</label>
    <input type="file" accept="image/*" id="f-cover" />
    <div id="cover-prev"></div>
    <div class="tabs"><label style="margin:0">content <span class="hint">· markdown</span></label>
      <span><button class="tab on" id="tab-write" type="button">write</button><button class="tab" id="tab-preview" type="button">preview</button></span></div>
    <div class="toolbar">
      <button type="button" data-md="**|**" title="bold"><b>B</b></button>
      <button type="button" data-md="*|*" title="italic"><i>I</i></button>
      <button type="button" data-md="## |" title="heading">H</button>
      <button type="button" data-md="> |" title="quote">❝</button>
      <button type="button" data-md="- |" title="list">•</button>
      <button type="button" data-md="\`|\`" title="code">&lt;/&gt;</button>
      <button type="button" data-md="[|](https://)" title="link">🔗</button>
      <button type="button" id="add-image" title="photo">🖼 photo</button>
      <input type="file" accept="image/*" id="img-input" hidden />
    </div>
    <textarea id="f-md" placeholder="Write in markdown…&#10;&#10;## A heading&#10;Some **bold** text, a [link](https://...)&#10;&#10;Use the 🖼 button to add photos."></textarea>
    <div id="md-preview" class="article content" hidden></div>
    <div class="cta"><button class="btn primary" id="save-btn" type="button">publish</button>
    <a class="btn" href="#/blog" id="cancel-btn">cancel</a></div>
  </div>`;
}

function bindPostEditor() {
  const textarea = $('f-md');
  bindFields(postDraft, { 'f-title': 'title', 'f-tag': 'tag', 'f-date': 'date', 'f-md': 'md' });

  const showCover = () => $('cover-prev').innerHTML = imagePreview(postDraft.cover, 200);
  showCover();
  bindImageUpload($('f-cover'), url => { postDraft.cover = url; showCover(); });

  const wrapSelection = (before, after = '') => {
    const start = textarea.selectionStart, end = textarea.selectionEnd, selected = textarea.value.slice(start, end);
    textarea.setRangeText(before + selected + after, start, end, 'end');
    if (!selected) textarea.selectionStart = textarea.selectionEnd = start + before.length;
    textarea.focus();
    postDraft.md = textarea.value;
  };
  document.querySelectorAll('[data-md]').forEach(b => b.onclick = () => wrapSelection(...b.dataset.md.split('|')));
  $('add-image').onclick = () => $('img-input').click();
  bindImageUpload($('img-input'), url => {
    const key = 'i' + Date.now().toString(36);
    postDraft.images[key] = url;
    wrapSelection(`\n\n![caption](img:${key})\n\n`);
  });

  const showTab = writing => {
    $('tab-write').classList.toggle('on', writing);
    $('tab-preview').classList.toggle('on', !writing);
    textarea.hidden = !writing;
    $('md-preview').hidden = writing;
    document.querySelector('.toolbar').style.display = writing ? '' : 'none';
    if (!writing) $('md-preview').innerHTML = renderMarkdown(postDraft.md, postDraft.images) || '<p class="hint">nothing to preview yet</p>';
  };
  $('tab-write').onclick = () => showTab(true);
  $('tab-preview').onclick = () => showTab(false);

  $('save-btn').onclick = async () => {
    if (!postDraft.title.trim()) return alert('Please add a title ✿');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(postDraft.date)) return alert('Date must look like 2026-10-25');
    const post = postToSave(postDraft);
    if (await withSavingState($('save-btn'), () => api.savePost(post))) location.hash = '#/post/' + post.id;
  };
}

function postToSave(draft) {
  const { _isNew, blocks, created_at, ...post } = draft;
  // drop images whose markdown reference was deleted
  post.images = Object.fromEntries(Object.entries(post.images || {}).filter(([key]) => post.md.includes('img:' + key)));
  if (_isNew) post.id = (slugify(post.title) || 'post') + '-' + Date.now().toString(36);
  return post;
}

async function confirmDeletePost(id) {
  if (!confirm('Delete this post?')) return;
  if (await api.deletePost(id)) location.hash = '#/blog';
}

/* ---------- projects (public read, admin write) ---------- */
const projectsComingSoon = `
<div class="card soon"><div class="big"><span class="brush blue">coming soon</span></div>
<p>coming soon ✿</p></div>`;

const projectAdminButtons = p => isAdmin() ? `<a class="btn small" href="#/project-edit/${esc(p.id)}">edit</a>
      <button class="btn small danger" type="button" onclick="confirmDeleteProject(${Number(p.id)})">delete</button>` : '';

const projectCard = p => `
<article class="card project-card fade" id="project-${esc(p.id)}">
  <a href="#/project/${esc(p.id)}">${p.image ? `<img class="project-img" src="${esc(p.image)}" alt="">` : `<div class="project-img project-thumb"></div>`}</a>
  <div class="project-body">
    ${tagBadge(p.tag)}
    <h3><a href="#/project/${esc(p.id)}">${esc(p.title)}</a></h3>
    ${p.description ? `<p class="project-desc">${esc(p.description)}</p>` : ''}
    ${techBadges(p.techstack)}
    ${linkBadges(linksOf(p))}
    <div class="project-actions">
      <a class="btn small" href="#/project/${esc(p.id)}">details</a>
      ${projectAdminButtons(p)}
    </div>
  </div>
</article>`;

const projectGrid = projects => projects.length
  ? `<div class="grid">${projects.map(projectCard).join('')}</div>`
  : projectsComingSoon;

function projectsPage(projects) {
  return `
  <section class="block fade">
    ${sectionHeader('h1', 'projects', "things I'm building",
      isAdmin() ? '<a class="btn primary small" href="#/project-edit/new" id="projects-add">+ add project</a>' : '')}
    ${configNotice()}
    ${projectGrid(projects)}
  </section>`;
}

function projectPage(p) {
  if (!p) return notFound('project', '#/projects', 'projects');
  return `
  <article class="article fade">
    <a class="back" href="#/projects" id="back-projects">← back to projects</a>
    <h1>${esc(p.title)}</h1>
    <div class="meta">${tagBadge(p.tag)}${p.created_at ? formatDate(p.created_at.slice(0, 10)) : ''}</div>
    ${p.image ? `<img class="cover" src="${esc(p.image)}" alt="">` : ''}
    ${p.description ? `<div class="content"><p class="project-desc">${esc(p.description)}</p></div>` : ''}
    ${techBadges(p.techstack)}
    ${linkBadges(linksOf(p))}
    ${isAdmin() ? `<div class="cta">${projectAdminButtons(p)}</div>` : ''}
  </article>`;
}

let projectDraft = null;

function projectEditor(existing) {
  projectDraft = existing ? { ...existing } : { title: '', description: '', link: '', image: '', tag: '' };
  return `
  <div class="editor fade">
    <h1 class="sec-title"><span class="brush blue">${existing ? 'edit project' : 'new project'}</span></h1>
    <label for="p-title">title</label>
    <input type="text" id="p-title" placeholder="Project name" />
    <div class="frow2">
      <div><label for="p-tag">tag</label><input type="text" id="p-tag" placeholder="backend, tool…" /></div>
      <div><label for="p-link">project link</label><input type="text" id="p-link" placeholder="https://github.com/…" /></div>
    </div>
    <label for="p-description">description</label>
    <textarea id="p-description" placeholder="What does this project do?"></textarea>
    <label for="p-tech">tech stack <span class="hint">· separate with commas</span></label>
    <input type="text" id="p-tech" placeholder="Java, Spring Boot, PostgreSQL" />
    <label>project image (optional)</label>
    <input type="file" accept="image/*" id="p-image" />
    <div id="p-image-prev"></div>
    <div class="cta"><button class="btn primary" id="p-save" type="button">${existing ? 'save changes' : 'add project'}</button>
    <a class="btn" href="#/projects">cancel</a></div>
  </div>`;
}

function bindProjectEditor() {
  bindFields(projectDraft, { 'p-title': 'title', 'p-tag': 'tag', 'p-link': 'link', 'p-description': 'description' });
  $('p-tech').value = (projectDraft.techstack || []).join(', ');
  $('p-tech').oninput = e => projectDraft.techstack = e.target.value.split(',').map(s => s.trim()).filter(Boolean);

  const showImage = () => $('p-image-prev').innerHTML = imagePreview(projectDraft.image, 200);
  showImage();
  bindImageUpload($('p-image'), url => { projectDraft.image = url; showImage(); });

  $('p-save').onclick = async () => {
    if (!projectDraft.title.trim()) return alert('Please add a project title ✿');
    const { created_at, id, ...fields } = projectDraft;
    const project = { ...fields, id: id ? Number(id) : undefined };
    if (await withSavingState($('p-save'), () => api.saveProject(project))) location.hash = '#/projects';
  };
}

async function confirmDeleteProject(id) {
  if (!confirm('Delete this project?')) return;
  if (!await api.deleteProject(id)) return;
  if (location.hash === '#/projects') route(); // hash won't change, so re-render by hand
  else location.hash = '#/projects';
}

/* ---------- song (public read, admin write) ---------- */
const youtubeId = u => { const m = String(u || '').match(/(?:youtu\.be\/|[?&]v=|embed\/)([\w-]{11})/); return m ? m[1] : ''; };

function songSection(song) {
  const s = songOrDefault(song) || {};
  if (!s.title) return '';
  return `
  <section class="block" id="song">
    <h2 class="sec-title"><span class="brush pink">soundtrack of this season</span></h2>
    <p class="sec-sub">the song that sounds like where I am right now</p>
    <a class="card player" href="#/song" id="song-link">
      <svg class="vinyl" viewBox="0 0 100 100" aria-hidden="true">
        <g filter="url(#rough2)" fill="none" stroke="#2b2740" stroke-width="2.5">
          <circle cx="50" cy="50" r="44"/><circle cx="50" cy="50" r="30" stroke="#c9b6ff" stroke-width="2"/>
          <circle cx="50" cy="50" r="12" fill="#ffd2e8"/><circle cx="50" cy="50" r="2" fill="#2b2740"/>
        </g>
      </svg>
      <div class="player-info">
        <div class="now">now playing</div>
        <h3>${esc(s.title)}</h3>
        <div class="artist">${esc(s.artist)}</div>
        ${s.note ? `<p class="song-note">“${esc(s.note)}”</p>` : ''}
      </div>
      <span class="yt">listen & lyrics →</span>
    </a>
  </section>`;
}

// [character, left %, duration s, delay s, colour class]
const FLOATING_NOTES = [['♪', 6, 19, 0, 'p'], ['♫', 18, 24, 6, 'k'], ['✦', 31, 17, 3, 'b'], ['♪', 47, 22, 9, 'k'], ['♡', 62, 20, 2, 'p'], ['♫', 74, 26, 11, 'b'], ['✦', 85, 18, 5, 'p'], ['♪', 93, 23, 8, 'k']];

function songBackground() {
  const wave = (cls, color, y, amplitude) => `
    <svg class="wave ${cls}" viewBox="0 0 1200 120" preserveAspectRatio="none" aria-hidden="true">
      <g filter="url(#rough2)"><path d="M0 ${y} q75 -${amplitude} 150 0 t150 0 t150 0 t150 0 t150 0 t150 0 t150 0 t150 0" fill="none" stroke="${color}" stroke-width="4" stroke-linecap="round"/></g>
    </svg>`;
  const notes = FLOATING_NOTES
    .map(([ch, left, duration, delay, colour]) => `<span class="note ${colour}" style="left:${left}%;animation-duration:${duration}s;animation-delay:-${delay}s">${ch}</span>`).join('');
  return `<div class="song-bg" aria-hidden="true">
    ${wave('w1', '#c4b0ff', 70, 45)}${wave('w2', '#ffb8dc', 60, 38)}${wave('w3', '#a9c6ff', 66, 30)}
    ${notes}
  </div>`;
}

function songPlayer(song, videoId, link) {
  if (videoId && location.protocol === 'file:') {
    // YouTube refuses to embed into file:// pages, so link out to a thumbnail instead
    return `<a class="video thumb-fallback" href="${esc(link)}" target="_blank" rel="noopener" aria-label="watch ${esc(song.title)} on YouTube"><img src="https://img.youtube.com/vi/${esc(videoId)}/hqdefault.jpg" alt=""><span class="play-badge">▶ watch on youtube</span></a><p class="hint" style="margin-top:8px">embedded player needs the site to run on http(s) — it works once deployed or via a local server.</p>`;
  }
  if (videoId) return `<div class="video"><iframe src="https://www.youtube.com/embed/${esc(videoId)}" title="${esc(song.title)}" loading="lazy" allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share" referrerpolicy="strict-origin-when-cross-origin" allowfullscreen></iframe></div>`;
  if (link) return `<a class="btn primary" href="${esc(link)}" target="_blank" rel="noopener">listen on youtube ↗</a>`;
  return '';
}

function lyricsCredit(song) {
  if (!song.lyrics || !song.creditName) return '';
  const creditUrl = safeUrl(song.creditUrl);
  const name = creditUrl ? `<a href="${esc(creditUrl)}" target="_blank" rel="noopener">${esc(song.creditName)} ↗</a>` : esc(song.creditName);
  return `<p class="credit">lyrics & translation by ${name}</p>`;
}

function songPage(song) {
  const s = songOrDefault(song);
  if (!s || !s.title) return emptyState('no song yet ✿');
  const link = safeUrl(s.url);
  return songBackground() + `
  <section class="block fade song-page">
    <div class="row"><div>
      <h1 class="sec-title"><span class="brush pink">soundtrack of this season</span></h1>
      <p class="sec-sub">the song that sounds like where I am right now</p>
    </div>
    ${isAdmin() ? `<a class="btn small" href="#/song-edit" id="edit-song">edit song</a>` : ''}</div>
    <div class="song-layout">
      <div class="song-media">
        ${songPlayer(s, youtubeId(s.url), link)}
        <h2 class="song-title">${esc(s.title)}</h2>
        <div class="artist">${esc(s.artist)}</div>
        ${s.note ? `<p class="song-note">“${esc(s.note)}”</p>` : ''}
        ${link ? `<p style="margin-top:12px"><a class="yt" href="${esc(link)}" target="_blank" rel="noopener">open on youtube ↗</a></p>` : ''}
      </div>
      <div class="lyrics">
        <h3>lyrics</h3>
        ${s.lyrics ? `<div class="lyrics-text">${esc(s.lyrics)}</div>` : '<p class="hint">lyrics coming soon ✿</p>'}
        ${lyricsCredit(s)}
      </div>
    </div>
  </section>`;
}

let songDraft = null;

function songEditor(song) {
  songDraft = { ...(songOrDefault(song) || {}) };
  return `
  <div class="editor fade">
    <h1 class="sec-title"><span class="brush pink">edit song</span></h1>
    <div class="frow2">
      <div><label for="sg-title">title</label><input type="text" id="sg-title" placeholder="Song title" /></div>
      <div><label for="sg-artist">artist</label><input type="text" id="sg-artist" placeholder="Artist" /></div>
    </div>
    <label for="sg-url">song link</label>
    <input type="text" id="sg-url" placeholder="https://youtu.be/…" />
    <label for="sg-note">note (optional)</label>
    <input type="text" id="sg-note" placeholder="A line about this song" />
    <label for="sg-lyrics">lyrics</label>
    <textarea id="sg-lyrics" placeholder="Paste the lyrics here…"></textarea>
    <div class="frow2">
      <div><label for="sg-credit-name">lyrics credit name</label><input type="text" id="sg-credit-name" placeholder="kazelyrics" /></div>
      <div><label for="sg-credit-url">lyrics credit link</label><input type="text" id="sg-credit-url" placeholder="https://…" /></div>
    </div>
    <div class="cta"><button class="btn primary" id="sg-save" type="button">save song</button>
    <a class="btn" href="#/song">cancel</a></div>
  </div>`;
}

function bindSongEditor() {
  bindFields(songDraft, {
    'sg-title': 'title', 'sg-artist': 'artist', 'sg-url': 'url',
    'sg-note': 'note', 'sg-lyrics': 'lyrics',
    'sg-credit-name': 'creditName', 'sg-credit-url': 'creditUrl'
  });
  $('sg-save').onclick = async () => {
    if (!songDraft.title.trim()) return alert('Please add a song title ✿');
    if (await withSavingState($('sg-save'), () => api.saveSong(songDraft))) location.hash = '#/song';
  };
}

/* ---------- study log (public read, admin write) ---------- */
let studyEntries = [];
const calendarState = { year: new Date().getFullYear(), month: new Date().getMonth(), selectedDate: null };
const STUDY_NOTES_PREVIEW_LENGTH = 160;

function streak(entries) {
  const days = new Set(entries.map(e => e.date));
  let count = 0;
  const day = new Date();
  if (!days.has(localDateKey(day))) day.setDate(day.getDate() - 1); // not logging today yet doesn't break the streak
  while (days.has(localDateKey(day))) { count++; day.setDate(day.getDate() - 1); }
  return count;
}

const groupByDate = entries => entries.reduce((byDate, e) => { (byDate[e.date] = byDate[e.date] || []).push(e); return byDate; }, {});

function studyPreview(entries) {
  const loggedDays = new Set(entries.map(e => e.date));
  const dots = [];
  for (let i = 27; i >= 0; i--) {
    const key = localDateKey(daysAgo(i));
    dots.push(`<span class="dot${loggedDays.has(key) ? ' on' : ''}${i === 0 ? ' now' : ''}" title="${formatDate(key)}"></span>`);
  }
  return `
  <section class="block" id="study-preview">
    <div class="row"><div><h2 class="sec-title"><span class="brush blue">study log</span></h2>
      <p class="sec-sub">small steady moving with my own pace</p></div>
      <a class="btn small" href="#/study" id="open-study">open log →</a></div>
    <div class="card sp">
      <div class="sp-top">
        <div class="stat"><b>${streak(entries)}</b>day streak 🔥</div>
        <div class="dots" aria-label="last 28 days">${dots.join('')}</div>
      </div>
      ${entries.length ? entries.slice(0, 3).map(e => `
        <a class="sp-item" href="#/study"><span class="sp-date">${formatDate(e.date)}</span><span>${esc(e.topic)}</span>${tagBadge(e.tag)}</a>`).join('')
        : '<p class="hint" style="margin-top:10px">no entries yet</p>'}
    </div>
  </section>`;
}

function calendarCard(entries) {
  const { year, month, selectedDate } = calendarState;
  const countByDate = {};
  entries.forEach(e => countByDate[e.date] = (countByDate[e.date] || 0) + 1);
  const firstOfMonth = new Date(year, month, 1);
  const leadingBlanks = (firstOfMonth.getDay() + 6) % 7; // week starts Monday
  const daysInMonth = new Date(year, month + 1, 0).getDate();
  let cells = '<span class="cal-empty"></span>'.repeat(leadingBlanks);
  for (let d = 1; d <= daysInMonth; d++) {
    const key = localDateKey(new Date(year, month, d));
    const count = countByDate[key];
    const cls = ['cal-day', count ? 'has-log' : '', key === today() ? 'is-today' : '', key === selectedDate ? 'is-sel' : ''].join(' ');
    cells += `<button type="button" class="${cls}" data-date="${key}" title="${count ? count + ' log' : 'no log'}">${d}</button>`;
  }
  const title = firstOfMonth.toLocaleDateString('en-GB', { month: 'long', year: 'numeric' });
  return `
  <div class="card calendar" id="calendar">
    <div class="cal-head">
      <button type="button" class="cal-nav" id="cal-prev" aria-label="previous month">‹</button>
      <span class="cal-title">${title}</span>
      <button type="button" class="cal-nav" id="cal-next" aria-label="next month">›</button>
    </div>
    <div class="cal-grid">${['M', 'T', 'W', 'T', 'F', 'S', 'S'].map(d => `<span class="cal-dow">${d}</span>`).join('')}${cells}</div>
  </div>`;
}

const studyEntryCard = (e, admin) => `
        <div class="card entry" id="entry-${e.id}">
          <div class="meta">${tagBadge(e.tag)}${e.mins ? e.mins + ' min' : ''}</div>
          <h3><a href="#/log/${e.id}">${esc(e.topic)}</a></h3>
          ${e.notes ? `<p>${esc(truncate(e.notes, STUDY_NOTES_PREVIEW_LENGTH))}</p>` : ''}
          ${e.image ? `<a href="#/log/${e.id}"><img class="entry-img" src="${esc(e.image)}" alt=""></a>` : ''}
          ${linkBadges(linksOf(e))}
          <a class="btn small" href="#/log/${e.id}">details</a>
          ${admin ? `<a class="btn small" href="#/log-edit/${e.id}">edit</a>` : ''}
          ${admin ? `<button class="x" title="delete" onclick="confirmDeleteStudy(${e.id})">✕</button>` : ''}
        </div>`;

const studyForm = selectedDate => `
    <form class="card studyform" id="study-form">
      <div class="frow">
        <input type="text" id="s-topic" placeholder="what did you learn${selectedDate ? '' : ' today'}?" required />
        <input type="date" id="s-date" value="${selectedDate || today()}" />
      </div>
      <textarea id="s-notes" placeholder="description / notes (optional)"></textarea>
      <div class="frow">
        <input type="text" id="s-link" placeholder="links (separate with space or comma)" />
        <input type="file" id="s-image" accept="image/*" />
      </div>
      <div class="frow">
        <input type="text" id="s-tag" placeholder="tag (e.g. postgres)" />
        <input type="number" id="s-mins" min="0" placeholder="minutes" />
        <button class="btn primary small" type="submit" id="s-add">+ add to log</button>
      </div>
    </form>`;

function studyStats(entries) {
  const totalMinutes = entries.reduce((sum, e) => sum + (+e.mins || 0), 0);
  return `
        <div class="stats">
          <div class="stat"><b>${streak(entries)}</b>day streak 🔥</div>
          <div class="stat"><b>${new Set(entries.map(e => e.date)).size}</b>days logged</div>
          <div class="stat"><b>${(totalMinutes / 60).toFixed(1)}</b>hours studied</div>
        </div>`;
}

function studyPage() {
  const { selectedDate } = calendarState;
  const admin = isAdmin();
  const shown = selectedDate ? studyEntries.filter(e => e.date === selectedDate) : studyEntries;
  const list = Object.entries(groupByDate(shown)).map(([date, entries]) => `
    <div class="day"><div class="day-date">${formatDate(date)}</div>
      <div>${entries.map(e => studyEntryCard(e, admin)).join('')}</div></div>`).join('');
  const empty = selectedDate ? emptyState(`no log on ${formatDate(selectedDate)}`) : emptyState('nothing logged yet ✿');
  return `
  <section class="block fade">
    <div class="study-head">
      <div class="study-intro">
        <h1 class="sec-title"><span class="brush pink">study log</span></h1>
        <p class="sec-sub">what I learned, day by day</p>
        ${studyStats(studyEntries)}
      </div>
      <div class="study-cal">${calendarCard(studyEntries)}</div>
    </div>
    <div class="study-main${admin ? ' has-form' : ''}">
      ${admin ? studyForm(selectedDate) : ''}
      <div class="study-list">
        <div class="row list-head"><h2 class="list-title">${selectedDate ? formatDate(selectedDate) : 'all entries'}</h2>
          ${selectedDate ? '<button class="btn small" id="show-all" type="button">show all</button>' : ''}</div>
        ${list || empty}
      </div>
    </div>
  </section>`;
}

function refreshStudy() {
  const y = window.scrollY;
  app.innerHTML = studyPage();
  bindStudy();
  window.scrollTo(0, y);
}

async function reloadStudy() {
  studyEntries = await api.study();
  refreshStudy();
}

function readStudyForm() {
  const value = id => $(id).value.trim();
  return {
    date: value('s-date') || today(), topic: value('s-topic'), notes: value('s-notes'),
    links: parseLinks(value('s-link')), image: '', tag: value('s-tag'),
    mins: value('s-mins') ? +value('s-mins') : null
  };
}

function bindStudy() {
  const form = $('study-form');
  if (form) form.onsubmit = async e => {
    e.preventDefault();
    const entry = readStudyForm();
    if (!entry.topic) return;
    const file = $('s-image').files[0];
    if (file) {
      const url = await api.upload(file);
      if (!url) return;
      entry.image = url;
    }
    if (await api.addStudy(entry)) await reloadStudy();
  };
  const shiftMonth = n => {
    const d = new Date(calendarState.year, calendarState.month + n, 1);
    calendarState.year = d.getFullYear();
    calendarState.month = d.getMonth();
    refreshStudy();
  };
  $('cal-prev').onclick = () => shiftMonth(-1);
  $('cal-next').onclick = () => shiftMonth(1);
  document.querySelectorAll('.cal-day').forEach(b => b.onclick = () => {
    const date = b.dataset.date;
    calendarState.selectedDate = calendarState.selectedDate === date ? null : date; // click again to deselect
    refreshStudy();
  });
  const showAll = $('show-all');
  if (showAll) showAll.onclick = () => { calendarState.selectedDate = null; refreshStudy(); };
}

async function confirmDeleteStudy(id) {
  if (!confirm('Delete this entry?')) return;
  if (await api.deleteStudy(id)) await reloadStudy();
}

function studyEntryPage(e) {
  if (!e) return notFound('log', '#/study', 'study log');
  return `
  <article class="article fade">
    <a class="back" href="#/study" id="back-study">← back to study log</a>
    <h1>${esc(e.topic)}</h1>
    <div class="meta">${tagBadge(e.tag)}${formatDate(e.date)}${e.mins ? ' · ' + e.mins + ' min' : ''}</div>
    ${e.image ? `<img class="cover" src="${esc(e.image)}" alt="">` : ''}
    ${e.notes ? `<div class="content"><p>${esc(e.notes).replace(/\n/g, '<br>')}</p></div>` : ''}
    ${linkBadges(linksOf(e))}
    ${isAdmin() ? `<div class="cta"><a class="btn small" href="#/log-edit/${e.id}">edit</a></div>` : ''}
  </article>`;
}

let studyDraft = null;

function studyEntryEditor(e) {
  studyDraft = { ...e, links: linksOf(e) };
  return `
  <div class="editor fade">
    <h1 class="sec-title"><span class="brush pink">edit study log</span></h1>
    <label for="l-topic">topic</label><input type="text" id="l-topic" />
    <div class="frow2">
      <div><label for="l-date">date</label><input type="date" id="l-date" /></div>
      <div><label for="l-mins">minutes</label><input type="number" id="l-mins" min="0" /></div>
    </div>
    <label for="l-tag">tag</label><input type="text" id="l-tag" />
    <label for="l-notes">description</label><textarea id="l-notes"></textarea>
    <label for="l-links">links <span class="hint">· separate with space or comma</span></label><input type="text" id="l-links" />
    <label>image (optional)</label>
    <input type="file" accept="image/*" id="l-image" />
    <div id="l-image-prev"></div>
    <div class="cta"><button class="btn primary" id="l-save" type="button">save changes</button>
    <a class="btn" href="#/log/${e.id}">cancel</a></div>
  </div>`;
}

function readStudyEntryEditor() {
  const value = id => $(id).value.trim();
  return {
    topic: value('l-topic'), date: $('l-date').value || today(),
    mins: $('l-mins').value ? +$('l-mins').value : null, tag: value('l-tag'),
    notes: value('l-notes'), image: studyDraft.image || '', link: '', // links now live in `links`
    links: parseLinks($('l-links').value)
  };
}

function bindStudyEntryEditor() {
  $('l-topic').value = studyDraft.topic || '';
  $('l-date').value = studyDraft.date || today();
  $('l-mins').value = studyDraft.mins ?? '';
  $('l-tag').value = studyDraft.tag || '';
  $('l-notes').value = studyDraft.notes || '';
  $('l-links').value = studyDraft.links.join(' ');

  const showImage = () => {
    $('l-image-prev').innerHTML = studyDraft.image
      ? `${imagePreview(studyDraft.image, 160)}<br><button class="btn small" type="button" id="l-image-remove">remove image</button>` : '';
    const remove = $('l-image-remove');
    if (remove) remove.onclick = () => { studyDraft.image = ''; showImage(); };
  };
  showImage();
  bindImageUpload($('l-image'), url => { studyDraft.image = url; showImage(); });

  $('l-save').onclick = async () => {
    if (!$('l-topic').value.trim()) return alert('Please add a topic ✿');
    const entry = readStudyEntryEditor();
    if (await withSavingState($('l-save'), () => api.updateStudy(studyDraft.id, entry))) location.hash = '#/log/' + studyDraft.id;
  };
}

/* ---------- home & about ---------- */
const TECH_I_LIKE = ['Java', 'Spring Boot', 'Go', 'PostgreSQL', 'MongoDB', 'Redis', 'Kafka'];

function homePage({ posts, studyLog, song, projects }) {
  return `
  ${configNotice()}
  <section class="hero fade">
    <div>
      <div class="hello">hi, I'm</div>
      <h1 class="name"><span class="w"><span class="grad g1">a</span><span class="brush manda"><span class="grad g1">manda</span></span></span> <span class="w grad g2">farliana</span> <span class="w grad g3">setyasari</span></h1>
      <p class="desc">a software engineer, backend interest.</p>
      <div class="cta">
        <a class="btn primary" href="#/projects" id="cta-projects">see projects</a>
        <a class="btn" href="#/blog" id="cta-blog">read my blog</a>
      </div>
    </div>
  </section>
  ${aboutSection()}
  <section class="block" id="projects">
    ${sectionHeader('h2', 'projects', "things I'm building",
      isAdmin() ? '<a class="btn small" href="#/project-edit/new" id="home-add-project">+ add project</a>' : '')}
    ${projectGrid(projects.slice(0, 3))}
  </section>
  ${studyPreview(studyLog)}
  <section class="block">
    ${sectionHeader('h2', 'latest writing', 'notes, learnings & tutorials', '<a class="btn small" href="#/blog" id="all-posts">all posts →</a>')}
    ${postGrid(posts.slice(0, 3))}
  </section>
  ${songSection(song)}`;
}

function aboutSection() {
  return `
  <section class="block" id="about">
    <h2 class="sec-title"><span class="brush pink">about me</span></h2>
    <p class="sec-sub">a little more about me</p>
    <div class="about-grid">
      <div class="card"><h3>call me manda ✿</h3><p>I mostly working with java & golang. My dream is I really wanna get good at building and handling high-scale distributed systems!!!</p></div>
      <div class="card contact-card">
        <div class="contact-head">
          <h3>say hi ✿</h3>
          <span class="contact-badge">open to connect</span>
        </div>
        <p class="contact-lead">reach me here — always happy to talk:D</p>
        <div class="contact-links">
          <a class="contact-link" href="mailto:amandafarlianasetyasari@gmail.com" id="link-email">
            <span class="ic mail"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="5" width="18" height="14" rx="2"/><path d="m3 7 9 6 9-6"/></svg></span>
            <span class="meta-line"><small>email</small><b>amandafarlianasetyasari@gmail.com</b></span>
            <span class="arrow" aria-hidden="true">↗</span>
          </a>
          <a class="contact-link" href="https://github.com/nekkuzuria" target="_blank" rel="noopener" id="link-github">
            <span class="ic github"><svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 .5C5.7.5.5 5.7.5 12c0 5.1 3.3 9.4 7.9 10.9.6.1.8-.2.8-.6v-2c-3.2.7-3.9-1.5-3.9-1.5-.5-1.3-1.3-1.7-1.3-1.7-1-.7.1-.7.1-.7 1.1.1 1.7 1.2 1.7 1.2 1 1.7 2.7 1.2 3.3.9.1-.7.4-1.2.7-1.5-2.6-.3-5.3-1.3-5.3-5.8 0-1.3.5-2.3 1.2-3.1-.1-.3-.5-1.5.1-3.1 0 0 1-.3 3.2 1.2a11 11 0 0 1 5.8 0C18.9 4.3 19.9 4.6 19.9 4.6c.6 1.6.2 2.8.1 3.1.8.8 1.2 1.8 1.2 3.1 0 4.5-2.7 5.5-5.3 5.8.4.4.8 1.1.8 2.2v3.3c0 .4.2.7.8.6 4.6-1.5 7.9-5.8 7.9-10.9C23.5 5.7 18.3.5 12 .5z"/></svg></span>
            <span class="meta-line"><small>github</small><b>@nekkuzuria</b></span>
            <span class="arrow" aria-hidden="true">↗</span>
          </a>
          <a class="contact-link" href="https://linkedin.com/in/amandasetyasari" target="_blank" rel="noopener" id="link-linkedin">
            <span class="ic linkedin"><svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M4.98 3.5a2.5 2.5 0 1 1 0 5 2.5 2.5 0 0 1 0-5zM3 9h4v12H3zM9 9h3.8v1.7h.1c.5-.9 1.8-1.9 3.7-1.9 4 0 4.7 2.6 4.7 6V21h-4v-5.3c0-1.3 0-2.9-1.8-2.9s-2 1.4-2 2.8V21H9z"/></svg></span>
            <span class="meta-line"><small>linkedin</small><b>in/amandasetyasari</b></span>
            <span class="arrow" aria-hidden="true">↗</span>
          </a>
        </div>
      </div>
    </div>
    <h2 class="sec-title" style="margin-top:50px">tech I like</h2>
    <div class="chips">${TECH_I_LIKE.map(c => `<span class="chip">${c}</span>`).join('')}</div>
  </section>`;
}

/* ---------- admin / auth ---------- */
async function login(provider) {
  const { error } = await sb.auth.signInWithOAuth({ provider, options: { redirectTo: location.origin + location.pathname } });
  if (error) reportFailure(error);
}
async function logout() { await sb.auth.signOut(); location.hash = '#/'; }

function adminPanel() {
  if (!CONFIGURED) return notConfigured;
  if (isAdmin()) return `
    <p class="sec-sub">signed in as ${esc(session.user.email)}</p>
    <div class="cta"><a class="btn primary" href="#/write" id="adm-write">+ new post</a>
      <a class="btn" href="#/project-edit/new" id="adm-project">+ new project</a>
      <a class="btn" href="#/song-edit" id="adm-song">edit song</a>
      <a class="btn" href="#/study" id="adm-study">study log</a>
      <button class="btn" id="adm-logout" onclick="logout()">sign out</button></div>`;
  if (session) return `
    <p class="sec-sub">${esc(session.user.email)} isn't allowed to edit this site.</p>
    <div class="cta"><button class="btn" onclick="logout()">sign out</button></div>`;
  return `
    <p class="sec-sub">only the site owner can sign in. Everyone else can read ✿</p>
    <div class="cta"><button class="btn primary" id="login-github" onclick="login('github')">continue with GitHub</button></div>`;
}

const adminPage = () => `<section class="block fade"><h1 class="sec-title"><span class="brush">admin</span></h1>${adminPanel()}</section>`;

/* ---------- router ---------- */
// Each route returns { html, nav?, bind? }. `nav` picks the highlighted nav link (defaults to the
// route name); `bind` wires up event handlers once the html is on the page.
const adminOnly = async render => isAdmin() ? render() : { html: needAdmin };

const routes = {
  async home() {
    const [posts, studyLog, song, projects] = await Promise.all([api.posts(), api.study(), api.song(), api.projects()]);
    return { html: homePage({ posts, studyLog, song, projects }) };
  },
  projects: async () => ({ html: projectsPage(await api.projects()) }),
  project: async id => ({ nav: 'projects', html: projectPage(await api.project(id)) }),
  'project-edit': async id => ({
    nav: 'projects',
    ...await adminOnly(async () => {
      if (id === 'new') return { html: projectEditor(null), bind: bindProjectEditor };
      const project = await api.project(id);
      return project ? { html: projectEditor(project), bind: bindProjectEditor } : { html: emptyState('project not found') };
    })
  }),
  blog: async () => ({ html: blogPage(await api.posts()) }),
  post: async id => ({ nav: 'blog', html: postPage(await api.post(id)) }),
  write: async () => ({ nav: 'blog', ...await adminOnly(() => ({ html: postEditor(), bind: bindPostEditor })) }),
  edit: async id => ({
    nav: 'blog',
    ...await adminOnly(async () => {
      const post = await api.post(id);
      return post ? { html: postEditor(post), bind: bindPostEditor } : { html: postPage(null) };
    })
  }),
  async study() {
    studyEntries = await api.study();
    return { html: studyPage(), bind: bindStudy };
  },
  log: async id => {
    const entry = (await api.study()).find(e => String(e.id) === id);
    return { nav: 'study', html: studyEntryPage(entry) };
  },
  'log-edit': async id => ({
    nav: 'study',
    ...await adminOnly(async () => {
      const entry = (await api.study()).find(e => String(e.id) === id);
      return entry ? { html: studyEntryEditor(entry), bind: bindStudyEntryEditor } : { html: studyEntryPage(null) };
    })
  }),
  song: async () => ({ html: songPage(await api.song()) }),
  'song-edit': () => adminOnly(async () => ({ html: songEditor(await api.song()), bind: bindSongEditor })),
  admin: () => ({ nav: '', html: adminPage() })
};

let latestNavigation = 0;
async function route() {
  const navigation = ++latestNavigation;
  const [, page, arg] = (location.hash || '#/').slice(1).split('/');
  const name = Object.prototype.hasOwnProperty.call(routes, page) ? page : 'home';
  const { html, nav = name, bind } = await routes[name](arg);
  if (navigation !== latestNavigation) return; // a newer navigation won
  app.innerHTML = html;
  document.querySelectorAll('[data-nav]').forEach(a => a.classList.toggle('active', a.dataset.nav === nav));
  $('admin-link').textContent = isAdmin() ? 'admin ●' : 'admin';
  if (bind) bind();
  window.scrollTo(0, 0);
}

window.addEventListener('hashchange', route);
if (sb) {
  sb.auth.getSession().then(({ data }) => { session = data.session; route(); });
  sb.auth.onAuthStateChange((_event, newSession) => {
    const wasAdmin = isAdmin();
    session = newSession;
    if (wasAdmin !== isAdmin()) route();
  });
} else route();

window.addEventListener('scroll', () => document.querySelector('.nav').classList.toggle('scrolled', window.scrollY > 8), { passive: true });

/* ---------- image lightbox ---------- */
document.addEventListener('click', e => {
  const img = e.target.closest('.article img.cover');
  if (!img) return;
  e.preventDefault();
  const box = document.createElement('div');
  box.className = 'lightbox';
  box.innerHTML = `<img src="${esc(img.src)}" alt="">`;
  const close = () => { box.remove(); document.removeEventListener('keydown', onKey); };
  const onKey = ev => { if (ev.key === 'Escape') close(); };
  box.onclick = close;
  document.addEventListener('keydown', onKey);
  document.body.appendChild(box);
});
