const PATH = 'vazherah-progress.json';
const FORMAT = 'vazherah-github-sync-v1';

function validItem(item) {
  return item && typeof item.id === 'string' && item.id.length > 0 && item.id.length <= 200;
}

export function mergeDocuments(remote, local) {
  if (remote && (remote.format !== FORMAT || !Array.isArray(remote.progressVersions) || !Array.isArray(remote.attempts))) {
    throw new Error('فایل همگام‌سازی نامعتبر است؛ اطلاعات موجود تغییر نکرد.');
  }
  const versions = [...(remote?.progressVersions || []), ...local.progress];
  const answers = [...(remote?.attempts || []), ...local.attempts];
  if (versions.length > 100000 || answers.length > 100000 ||
      versions.some(item => !validItem(item) || !Number.isFinite(item.updatedAt)) ||
      answers.some(item => !validItem(item) || !Number.isFinite(item.at) || typeof item.correct !== 'boolean')) {
    throw new Error('دادهٔ همگام‌سازی ناقص یا نامعتبر است.');
  }
  const progressVersions = [...new Map(versions.map(item => [JSON.stringify(item), item])).values()];
  const attemptMap = new Map();
  for (const item of answers) {
    const previous = attemptMap.get(item.id);
    if (previous && JSON.stringify(previous) !== JSON.stringify(item)) throw new Error('تعارض شناسهٔ پاسخ؛ همگام‌سازی متوقف شد.');
    attemptMap.set(item.id, item);
  }
  const latest = new Map();
  for (const item of progressVersions) {
    const previous = latest.get(item.id);
    if (!previous || item.updatedAt > previous.updatedAt ||
        (item.updatedAt === previous.updatedAt && JSON.stringify(item) > JSON.stringify(previous))) latest.set(item.id, item);
  }
  return { document: { format: FORMAT, progressVersions, attempts: [...attemptMap.values()] }, progress: [...latest.values()] };
}

function encodeLarge(value) {
  const bytes = new TextEncoder().encode(value);
  let binary = '';
  for (let offset = 0; offset < bytes.length; offset += 8192) binary += String.fromCharCode(...bytes.subarray(offset, offset + 8192));
  return btoa(binary);
}
function decode(value) {
  const binary = atob(value.replace(/\s/g, ''));
  return new TextDecoder('utf-8', {fatal:true}).decode(Uint8Array.from(binary, character => character.charCodeAt(0)));
}

export async function syncGithub(config, local, request = fetch) {
  const { owner, repo, token } = config;
  if (!/^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/.test(owner) || !/^[A-Za-z0-9_.-]{1,100}$/.test(repo) || !token || /\s/.test(token)) {
    throw new Error('نام حساب، نام مخزن یا کلید دسترسی معتبر نیست.');
  }
  const base = `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`;
  const headers = {Accept:'application/vnd.github+json', Authorization:`Bearer ${token}`, 'X-GitHub-Api-Version':'2022-11-28'};
  const metadataResponse = await request(base, {headers, cache:'no-store'});
  if (!metadataResponse.ok) throw new Error(`دسترسی به مخزن ممکن نیست (${metadataResponse.status}). نام مخزن و مجوز کلید را بررسی کنید.`);
  const metadata = await metadataResponse.json();
  if (metadata.private !== true) throw new Error('مخزن باید خصوصی باشد؛ هیچ داده‌ای ارسال نشد.');
  for (let retry = 0; retry < 3; retry++) {
    const read = await request(`${base}/contents/${PATH}`, {headers, cache:'no-store'});
    let remote = null, sha;
    if (read.ok) {
      const file = await read.json();
      if (file.type !== 'file' || file.encoding !== 'base64' || !file.content || !file.sha) throw new Error('خواندن فایل پیشرفت ممکن نیست یا حجم آن از حد پشتیبانی بیشتر است.');
      sha = file.sha;
      try { remote = JSON.parse(decode(file.content)); } catch { throw new Error('فایل پیشرفت GitHub قابل خواندن نیست؛ بازنویسی نشد.'); }
    } else if (read.status !== 404) throw new Error(`خواندن پیشرفت از GitHub ممکن نیست (${read.status}).`);
    const merged = mergeDocuments(remote, local);
    const content = JSON.stringify(merged.document);
    if (new TextEncoder().encode(content).length > 950000) throw new Error('حجم همگام‌سازی به محدودیت فایل نزدیک شده است؛ پشتیبان بگیرید.');
    const body = {message:'Update Vazherah learning progress', content:encodeLarge(content)};
    if (sha) body.sha = sha;
    const write = await request(`${base}/contents/${PATH}`, {method:'PUT', headers:{...headers,'Content-Type':'application/json'}, body:JSON.stringify(body)});
    if (write.ok) return merged;
    if ((write.status !== 409 && write.status !== 422) || retry === 2) throw new Error(`ذخیره در GitHub انجام نشد (${write.status}).`);
  }
}
