import { schedule, eligible, accuracy, dayKey, studyCards, isHighPriority, selectVocabulary } from './core.js';
import { openDB, all, put, backup, restoreMerge, recordAttempt, migrateVocabulary } from './db.js';
import { syncGithub } from './github-sync.js';
import { grammarQuestions } from './grammar-questions.js';

const app = document.querySelector('#app');
const titles = {dashboard:'نمای کلی',cards:'مرور واژگان',grammar:'آموزش گرامر',techniques:'تکنیک‌های آزمونی',quiz:'آزمون یادگرفته‌ها',reading:'درک مطلب و کلوز',weak:'نقاط نیازمند مرور',stats:'آمار پیشرفت',settings:'تنظیمات و پشتیبان'};
const categoryNames = {simple:'ساده',general:'عمومی',academic:'خاص',technical:'تخصصی'};
let db, content, astra, progress = {}, attempts = [], settings = {}, currentCard = null, flipped = false;
let filter = 'due', category = 'all', search = '', reviewGrade = 'all', lessonId = null, techniqueId = null, quiz = null, quizMode = 'learned', installEvent = null;
let syncTimer = null, syncing = false, syncAgain = false;
const fa = number => new Intl.NumberFormat('fa-IR').format(number);
const esc = value => String(value ?? '').replace(/[&<>"']/g, character => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[character]));
const byId = id => content.cards.find(item => item.id === id) || astra?.grammar.find(item=>item.id===id);
const date = timestamp => timestamp ? new Intl.DateTimeFormat('fa-IR',{dateStyle:'medium',timeStyle:'short'}).format(timestamp) : 'هنوز مرور نشده';
const elapsed = timestamp => {
  if (!timestamp) return '';
  const delta=Date.now()-timestamp;
  if (delta<0) return 'زمان ثبت در آینده است؛ ساعت دستگاه را بررسی کنید';
  const minutes=Math.floor(delta/60000);
  if (minutes<1) return 'همین حالا';
  if (minutes<60) return `${fa(minutes)} دقیقه پیش`;
  const hours=Math.floor(minutes/60);
  if (hours<24) return `${fa(hours)} ساعت پیش`;
  return `${fa(Math.floor(hours/24))} روز پیش`;
};
const percent = value => value === null ? '—' : `${fa(value)}٪`;
const message = text => { const box=document.querySelector('#toast'); box.textContent=text; box.classList.add('show'); setTimeout(()=>box.classList.remove('show'),3000); };
const heading = (title, subtitle, extra='') => `<div class="page-heading"><div><h1>${esc(title)}</h1><p>${esc(subtitle)}</p></div>${extra}</div>`;
const empty = (title, text) => `<div class="empty"><strong>${esc(title)}</strong>${esc(text)}</div>`;
const button = (text, action, cls='btn') => `<button class="${cls}" data-action="${action}">${esc(text)}</button>`;
const gradeLabels = {again:'بلد نبودم',almost:'تقریباً بلد بودم',known:'بلد بودم'};

function markdown(raw) {
  const inline = line => esc(line).replace(/`([^`]+)`/g,'<code>$1</code>').replace(/\*\*([^*]+)\*\*/g,'<strong>$1</strong>').replace(/\*([^*]+)\*/g,'<em>$1</em>')
    .replace(/\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g,(_, target, label)=>esc(label || target));
  const lines=raw.split('\n'), rendered=[];
  for (let index=0;index<lines.length;index++) {
    const line=lines[index];
    const callout=line.match(/^> \[!(\w+)\]([-+]?)\s*(.*)$/);
    if (callout) {
      const body=[];
      while (index+1<lines.length && /^>/.test(lines[index+1])) body.push(lines[++index].replace(/^> ?/,''));
      const title=inline(callout[3]||'نکته');
      const bodyHtml=body.map(part=>part?`<p>${inline(part)}</p>`:'').join('');
      rendered.push(callout[2]==='-'?`<details class="lesson-callout"><summary>${title}</summary>${bodyHtml}</details>`:`<div class="lesson-callout"><strong>${title}</strong>${bodyHtml}</div>`);
    } else if (line.trim()==='>') continue;
    else if (line.startsWith('### ')) rendered.push(`<h3>${inline(line.slice(4))}</h3>`);
    else if (line.startsWith('> ')) rendered.push(`<blockquote dir="auto">${inline(line.slice(2))}</blockquote>`);
    else if (line.startsWith('- ')) rendered.push(`<p>• ${inline(line.slice(2))}</p>`);
    else if (line.trim()) rendered.push(`<p>${inline(line)}</p>`);
  }
  return rendered.join('');
}
async function refresh() {
  await migrateVocabulary(db, content.cards, content.legacyIdMap || {});
  progress = Object.fromEntries((await all(db,'progress')).map(item=>[item.id,item]));
  const oldGrammarIds=new Set(content.questions.filter(item=>item.type==='grammar').map(item=>item.id));
  attempts = (await all(db,'attempts')).filter(item=>!oldGrammarIds.has(item.questionId)).sort((a,b)=>a.at-b.at);
  settings = Object.fromEntries((await all(db,'settings')).map(item=>[item.id,item]));
  document.documentElement.classList.toggle('dark', settings.theme?.value === 'dark');
}
function currentRoute() { const value = location.hash.slice(1) || 'dashboard'; return titles[value] ? value : 'dashboard'; }
function metrics() {
  const cardIds=new Set(content.cards.map(item=>item.id));
  const lessonIds=new Set(astra.grammar.map(item=>item.id));
  const values=Object.values(progress);
  return {learned: values.filter(item=>cardIds.has(item.id)&&item.seen).length,
    due: values.filter(item=>cardIds.has(item.id)&&item.seen&&!item.retired&&item.due<=Date.now()).length,
    hard: values.filter(item=>cardIds.has(item.id)&&item.hard).length,
    lessons: values.filter(item=>lessonIds.has(item.id)&&item.seen).length,
    mastery: values.filter(item=>lessonIds.has(item.id)&&item.seen&&item.streak>=2).length};
}
function chart(days=7) {
  const bars=[];
  for(let index=days-1;index>=0;index--) {
    const d=new Date(); d.setHours(12,0,0,0); d.setDate(d.getDate()-index);
    const set=attempts.filter(item=>dayKey(item.at)===dayKey(d));
    const value=accuracy(set);
    bars.push(`<div class="chart-col" title="${esc(d.toLocaleDateString('fa-IR'))}: ${value===null?'بدون پاسخ':`${value}% از ${set.length} پاسخ`}"><span class="chart-label">${value===null?'—':fa(value)+'٪'}</span><div class="chart-bar" style="height:${value===null?2:Math.max(3,value)}%"></div><span class="chart-label">${esc(d.toLocaleDateString('fa-IR',{month:'numeric',day:'numeric'}))}</span></div>`);
  }
  return `<div class="chart" role="img" aria-label="درصد پاسخ صحیح هر روز">${bars.join('')}</div>`;
}
function dashboard() {
  const m=metrics(), correct=accuracy(attempts);
  const today=new Intl.DateTimeFormat('fa-IR',{dateStyle:'full'}).format(new Date());
  return heading('سلام، خوش آمدید','مسیر یادگیری‌تان را از همین‌جا ادامه دهید.',`<div class="date-chip">${esc(today)}</div>`)+
    `<section class="hero"><div class="hero-content"><div class="eyebrow">یک قدم کوچک، هر روز</div><h2>امروز چه چیزی یاد می‌گیرید؟</h2><p>${m.due ? `${fa(m.due)} واژه منتظر مرور شماست.` : 'مرور روزانه را شروع کنید و آموخته‌هایتان را ماندگارتر کنید.'}</p><a class="btn btn-light" href="#cards">شروع مرور روزانه ←</a></div><div class="hero-art">Aa</div></section>`+
    `<div class="metrics">${metric('واژه‌های مطالعه‌شده',m.learned,'از '+fa(content.cards.length)+' کارت','▤')}${metric('در انتظار مرور',m.due,'مرورهای سررسیدشده','◷')}${metric('گرامر مطالعه‌شده',m.lessons,'از '+fa(astra.grammar.length)+' درس','◈')}${metric('پاسخ صحیح',percent(correct),fa(attempts.length)+' پاسخ ثبت‌شده','◎',true)}</div>`+
    `<div class="section-heading"><h2>از کجا شروع کنیم؟</h2><a href="#stats">مشاهدهٔ همهٔ آمار ←</a></div><div class="quick-grid">${quick('مرور واژگان','کارت‌های جدید و مرورهای امروز','cards','▤')}${quick('یک مبحث گرامر','یادگیری کوتاه، همراه با مثال','grammar','◈')}${quick('خودت را امتحان کن','پرسش از مباحث مطالعه‌شده','quiz','✳')}</div>`+
    `<div class="section-heading"><h2>نگاهی به مسیر شما</h2></div><div class="grid-two"><section class="panel"><h3>دقت پاسخ‌ها در هفت روز اخیر</h3><p>درصد پاسخ درست؛ روز بدون پاسخ با خط کوتاه نمایش داده می‌شود.</p>${chart()}</section><section class="panel"><h3>میز مطالعه</h3><div class="progress-label"><span>واژگان مطالعه‌شده</span><span>${fa(m.learned)} / ${fa(content.cards.length)}</span></div><div class="bar"><span style="width:${100*m.learned/content.cards.length}%"></span></div><div class="progress-label"><span>گرامر مطالعه‌شده</span><span>${fa(m.lessons)} / ${fa(astra.grammar.length)}</span></div><div class="bar"><span style="width:${100*m.lessons/astra.grammar.length}%"></span></div><p>این اعداد میزان مطالعه‌اند؛ نشان‌دهندهٔ درصد کنکور نیستند.</p></section></div>`;
}
function metric(label,value,note,icon,raw=false){return `<div class="metric"><div class="metric-top"><span>${esc(label)}</span><span class="metric-icon">${icon}</span></div><strong>${raw?value:fa(value)}</strong><small>${esc(note)}</small></div>`}
function quick(title,desc,link,icon){return `<a class="mini-card" href="#${link}"><div class="metric-icon">${icon}</div><span class="arrow">←</span><h3>${esc(title)}</h3><p>${esc(desc)}</p></a>`}

function filteredCards() {
  return selectVocabulary(content.cards,progress,{filter,category,search,grade:filter==='due'?reviewGrade:'all'}).list;
}
function chooseCard(list, advance=false) {
  if(!list.length){currentCard=null;return;}
  const index=list.findIndex(card=>card.id===currentCard);
  if(filter==='random' && (advance||index<0)) currentCard=list[Math.floor(Math.random()*list.length)].id;
  else if(index<0) currentCard=list[0].id;
  else if(advance) currentCard=list[(index+1)%list.length].id;
}
function cardsView() {
  const selection=selectVocabulary(content.cards,progress,{filter,category,search,grade:filter==='due'?reviewGrade:'all'});
  const list=selection.list; chooseCard(list); const card=content.cards.find(item=>item.id===currentCard);
  const tabs=[['due','مرور امروز'],['priority',`اولویت بالا · ${fa(content.cards.filter(isHighPriority).length)}`],['new','جدید'],['forgotten','فراموش‌شده'],['hard','دشوار'],['all','همه'],['random','تصادفی'],['frequency','فراوانی'],['retired','کنارگذاشته‌شده']];
  const tools=`<div class="toolbar"><input class="input" id="card-search" placeholder="جست‌وجوی واژه یا معنی" value="${esc(search)}" aria-label="جست‌وجوی واژه"><select class="select" id="card-category" aria-label="دستهٔ واژه"><option value="all">همهٔ دسته‌ها</option>${Object.entries(categoryNames).map(([key,name])=>`<option value="${key}" ${category===key?'selected':''}>${name}</option>`).join('')}</select></div><div class="tabs">${tabs.map(([key,label])=>`<button class="tab ${filter===key?'active':''}" data-action="filter" data-value="${key}">${label}</button>`).join('')}</div>`;
  const counts=filter==='due'?`<div class="panel review-summary"><div class="review-counts"><span class="status-box status-known">بلد بودم <strong>${fa(selection.gradeCounts.known)}</strong></span><span class="status-box status-almost">تقریباً <strong>${fa(selection.gradeCounts.almost)}</strong></span><span class="status-box status-again">بلد نبودم <strong>${fa(selection.gradeCounts.again)}</strong></span><span class="status-box status-hard">★ دشوار <strong>${fa(selection.gradeCounts.hard)}</strong></span><span class="status-box status-unknown">⚠ نامشخص <strong>${fa(selection.gradeCounts.unknown)}</strong></span></div><p>نشان دشوار می‌تواند با وضعیت‌های دیگر مشترک باشد.</p><label>نمایش بر اساس آخرین پاسخ <select class="select" id="review-grade"><option value="all" ${reviewGrade==='all'?'selected':''}>همهٔ سررسیدشده‌ها</option>${Object.entries(gradeLabels).map(([key,label])=>`<option value="${key}" ${reviewGrade===key?'selected':''}>${label}</option>`).join('')}<option value="hard" ${reviewGrade==='hard'?'selected':''}>نشان‌دار دشوار</option></select></label><p>نمایش ${fa(list.length)} کارت؛ ترتیب از قدیمی‌ترین سررسید است.</p></div>`:['priority','new','all'].includes(filter)?`<p class="muted">${fa(selection.remaining)} از ${fa(selection.total)} واژه هنوز مطالعه نشده است.</p>`:'';
  if(!card) return heading('مرور واژگان','هر کارت را برگردانید، سپس میزان یادگیری را انتخاب کنید.')+tools+counts+empty('در این فهرست کارتی نیست','برای مرور واژه‌های مطالعه‌شده از فیلتر «مرور امروز» یا «همه» استفاده کنید.');
  const p=progress[card.id]||{};
  const family=(card.family||[]).map(item=>`<div class="family-item"><strong dir="ltr">${esc(item.word)}</strong> · ${esc(item.meaning)}<br><span dir="ltr">${esc(item.example)}</span></div>`).join('');
  const detail=flipped>=2?`<div class="example" dir="ltr">${esc(card.example)}</div><div class="meaning">${esc(card.meaning)}</div><div class="card-detail">${card.pos?`<div><strong>نقش:</strong> ${esc(card.pos)}</div>`:''}${card.usage?`<div><strong>کاربرد:</strong> ${esc(card.usage)}</div>`:''}<div><strong>تکرار در OCR:</strong> ${fa(card.frequency)}</div>${family?`<div><strong>هم‌خانواده‌های منتخب:</strong>${family}</div>`:''}<div><strong>آخرین وضعیت:</strong> <span class="status-box status-${['known','almost','again'].includes(p.lastGrade)?p.lastGrade:'unknown'}">${esc(gradeLabels[p.lastGrade]|| (p.lastGrade==='retire'?'دیگر نشان نده':p.seen?'ثبت نشده':'هنوز مطالعه نشده'))}</span></div><div><strong>زمان آخرین ثبت:</strong> ${date(p.last)}${p.last?` (${elapsed(p.last)})`:''}</div></div>`:flipped===1?`<div class="example" dir="ltr">${esc(card.example)}</div><div class="muted">برای دیدن معنی و خانواده دوباره لمس کنید</div>`:`<div class="muted">برای دیدن مثال، کارت را لمس کنید</div>`;
  return heading('مرور واژگان','اول مثال را ببینید؛ لمس دوم معنی و خانواده را نشان می‌دهد.')+tools+counts+`<div class="flash-wrap"><div class="progress-label"><span>${esc(categoryNames[card.category])} · ${fa(list.length)} کارت در فهرست</span><span>${p.hard?'★ دشوار':'برای ذخیره، میزان یادگیری را انتخاب کنید'}</span></div><div class="flash" role="button" tabindex="0" aria-label="نمایش مرحلهٔ بعد کارت" data-action="flip"><span class="tag">${esc(categoryNames[card.category])}</span><div class="word" lang="en">${esc(card.word)}</div>${detail}</div><div class="rating">${button('🔊 تلفظ','speak','btn btn-outline btn-small')}${button(p.hard?'برداشتن نشان دشوار':'☆ نشان دشوار','hard','btn btn-outline btn-small')}${button('کارت بعدی','next-card','btn btn-outline btn-small')}</div><div class="rating">${button('بلد نبودم','rate-again','btn btn-bad')}${button('تقریباً بلد بودم','rate-almost','btn btn-warn')}${button('بلد بودم','rate-known','btn btn-good')}${p.retired?button('بازگرداندن به مرور','rate-again','btn btn-outline'):button('دیگر نشان نده','rate-retire','btn btn-outline')}</div><p class="muted" style="text-align:center">ترتیب واژه‌های جدید: پرتکرارهای عمومی، خاص، ساده و تخصصی؛ سپس اولویت دوم و سوم. مرور امروز بر اساس قدیمی‌ترین موعد مرور مرتب می‌شود. ترجمهٔ جمله‌ها در فایل منبع موجود نبود.</p></div>`;
}
function grammarView() {
  const lessons=astra.grammar;
  if(!lessons.some(item=>item.id===lessonId)) lessonId=astra.grammar[0]?.id;
  const lesson=lessons.find(item=>item.id===lessonId), p=progress[lessonId]||{};
  return heading('گرامر، قدم به قدم','درس را بخوانید و وضعیت تسلط خود را ثبت کنید.')+`<div class="lesson-layout"><aside class="panel lesson-list">${astra.grammar.map(item=>`<button class="${item.id===lessonId?'active':''}" data-action="lesson" data-id="${esc(item.id)}">${progress[item.id]?.seen?'✓ ':''}${esc(item.title)}</button>`).join('')}</aside><article class="panel"><span class="eyebrow">درس گرامر</span><h2>${esc(lesson.title)}</h2><div class="lesson-body">${markdown(lesson.body)}</div><div class="rating">${button('نیاز به مرور','grammar-again','btn btn-bad')}${button('تا حدی یاد گرفتم','grammar-almost','btn btn-warn')}${button('یاد گرفتم','grammar-known','btn btn-good')}</div><p class="muted">آخرین مرور: ${date(p.last)} · مرور بعدی: ${date(p.due)}</p><a class="btn btn-soft btn-small" href="#quiz">آزمون از مباحث آموخته‌شده</a></article></div><details class="panel"><summary>فهرست قواعد ثبت‌شده در بانک (${fa((content.grammarCatalog||[]).length)})</summary><p>این فهرست شامل عنوان‌های نکات گرامری ثبت‌شده در بانک است، نه تعداد دفعات تکرار. برخی عنوان‌ها جزئی‌تر و مرتبط با درس‌های بالا هستند؛ فهرست بالا بر اساس نسخهٔ Astra تنظیم شده است. سؤال‌های چهارگزینه‌ای به درس‌های Astra مربوط‌اند. ارجاع‌ها ثبت اولیه‌اند و تأیید مستقل همهٔ موارد نیستند.</p>${(content.grammarCatalog||[]).map(rule=>`<p><strong>${esc(rule.title)}</strong>${rule.refs.length?' · '+esc(rule.refs.join('، ')):' · بدون ارجاع ثبت‌شده'}</p>`).join('')}</details>`;
}
function techniquesView() {
  if(!astra.techniques.some(item=>item.id===techniqueId)) techniqueId=astra.techniques[0]?.id;
  const section=astra.techniques.find(item=>item.id===techniqueId);
  return heading('تکنیک‌های آزمونی','درس‌ها و تمرین‌های فایل Astra، به ترتیب اصلی.')+`<div class="lesson-layout"><aside class="panel lesson-list">${astra.techniques.map(item=>`<button class="${item.id===techniqueId?'active':''}" data-action="technique" data-id="${esc(item.id)}">${esc(item.title)}</button>`).join('')}</aside><article class="panel"><h2>${esc(section.title)}</h2><div class="lesson-body">${markdown(section.body)}</div></article></div>`;
}
function quizHome(reading=false) {
  const available=reading?content.questions.filter(item=>item.type==='reading'):studyCards(content.cards,progress,quizMode);
  const grammar=grammarQuestions.filter(item=>eligible(item,progress,quizMode));
  const modes=reading?'':`<label>نوع انتخاب <select id="quiz-mode" class="select"><option value="learned" ${quizMode==='learned'?'selected':''}>مطالب یادگرفته‌شده</option><option value="problem" ${quizMode==='problem'?'selected':''}>مشکل‌دارها (تقریباً و بلد نبودم)</option><option value="weak" ${quizMode==='weak'?'selected':''}>نقاط ضعف</option><option value="due" ${quizMode==='due'?'selected':''}>موعد مرور</option></select></label>`;
  return heading(reading?'درک مطلب و کلوز':'آزمون یادگرفته‌ها',reading?'متن‌ها و سؤال‌های تألیفی را بخوانید و پاسخ دهید.':'دوست دارید از کلمات و قواعدی که تا الان یاد گرفته‌اید چند سؤال حل کنید؟')+
    `<div class="panel question-card"><span class="eyebrow">تمرین آفلاین</span><h2>${reading?'تمرین درک متن':'آزمون ترکیبی یادآوری'}</h2><p>${reading?'سؤال‌ها با متن مربوط نمایش داده می‌شوند.':`${fa(available.length)} واژه برای آزمون آماده است. واژه‌های کنارگذاشته‌شده وارد آزمون نمی‌شوند.`}</p>${!reading?'<div class="alert">یادآوری معنی، جاخالی با حرف اول، ترجمهٔ معکوس و خانواده را خودتان ارزیابی می‌کنید. جاخالی فعلاً از همان مثال آموزشی استفاده می‌کند؛ تشخیص معنی در جملهٔ جدید را نمی‌سنجد.</div>':''}<div class="toolbar">${modes}<label>تعداد سؤال <input type="number" class="select" id="quiz-count" min="1" max="${Math.max(1,available.length,grammar.length)}" value="${Math.min(5,Math.max(1,available.length))}" style="width:80px"></label></div>${available.length?button('شروع تمرین',reading?'start-reading':'start-quiz') : empty('هنوز واژهٔ واجد شرایط ندارید','یک حالت دیگر انتخاب کنید یا ابتدا واژه‌ای را مرور کنید.')}${!reading&&grammar.length?`<div class="rating">${button('سؤال‌های چهارگزینه‌ای آماده','start-grammar','btn btn-soft')}</div>`:''}</div>`;
}
function startQuiz(reading, grammar=false) {
  let pool=reading?content.questions.filter(item=>item.type==='reading'):grammar?grammarQuestions.filter(item=>eligible(item,progress,quizMode)):studyCards(content.cards,progress,quizMode);
  if(!reading) pool=[...pool].sort(()=>Math.random()-.5); else pool=[...pool].sort((a,b)=>a.id.localeCompare(b.id));
  const input=Number(document.querySelector('#quiz-count')?.value || 5), count=Math.max(1,Math.min(pool.length,Number.isFinite(input)?Math.floor(input):5));
  const items=pool.slice(0,count).map((item,index)=>{
    if(reading||grammar)return item;
    const prepared=content.questions.find(question=>question.type==='vocab'&&question.targetId===item.id&&eligible(question,progress,quizMode));
    if(index%5===1&&prepared)return prepared;
    const family=(item.family||[]).filter(relative=>progress[relative.id]?.seen&&!progress[relative.id]?.retired);
    let kind=['recall','context','hint','reverse','family'][index%5];
    if(kind==='family'&&!family.length)kind='recall';
    const escaped=item.word.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
    const blank=item.example.replace(new RegExp(escaped,'i'),kind==='hint'?`${item.word[0]}_______`:'_______');
    const prompts={recall:`معنی «${item.word}» را به یاد بیاورید.`,context:`جای خالی را با واژهٔ مناسب کامل کنید: ${blank}`,hint:`واژه را با کمک حرف اول کامل کنید: ${blank}`,reverse:`معادل انگلیسی را به یاد بیاورید: ${item.meaning}`,family:`یک هم‌خانوادهٔ مطالعه‌شده برای ${item.word} به یاد بیاورید.`};
    const solution=kind==='family'?family.map(relative=>`${relative.word}: ${relative.meaning}`).join(' · '):`${item.word}: ${item.meaning} — ${item.example}`;
    return {id:`recall-${item.id}-${kind}`,type:'vocab',self:true,kind,stem:prompts[kind],solution,dependencies:[item.id],targetId:item.id};
  });
  quiz={items,index:0,answered:false,revealed:false,choice:null,correct:0,ratings:{known:0,almost:0,assisted:0,again:0},reading}; render();
}
function quizView() {
  if(quiz.index>=quiz.items.length) return heading('نتیجهٔ تمرین','نتیجه در تاریخچهٔ همین دستگاه ذخیره شد.')+`<div class="panel question-card"><div class="eyebrow">تمرین تمام شد</div><h2>${fa(quiz.correct)} پاسخ درست از ${fa(quiz.items.length)}</h2>${Object.values(quiz.ratings).some(Boolean)?`<p>خودارزیابی: با اطمینان ${fa(quiz.ratings.known)} · با تردید ${fa(quiz.ratings.almost)} · با راهنمایی ${fa(quiz.ratings.assisted)} · فراموش‌شده ${fa(quiz.ratings.again)}</p>`:''}<p>در پاسخ‌های خودارزیابی، تردید و راهنمایی نیز در تعداد پاسخ درست لحاظ شده‌اند. این نتیجه پیش‌بینی قطعی کنکور نیست.</p>${button('تمرین تازه','quiz-home')}</div>`;
  const q=quiz.items[quiz.index], t=q.type==='vocab'?'واژگان':q.type==='grammar'?'گرامر':'درک مطلب';
  if(q.self)return heading('آزمون یادآوری',`سؤال ${fa(quiz.index+1)} از ${fa(quiz.items.length)}`)+`<div class="panel question-card"><span class="eyebrow">${q.kind==='context'||q.kind==='hint'?'جاخالی از مثال آموزشی':'یادآوری فعال'}</span><p class="question-stem" dir="auto">${esc(q.stem)}</p>${quiz.revealed?`<div class="answer" dir="auto">${esc(q.solution)}</div><p>چطور پاسخ دادید؟</p><div class="rating">${button('با اطمینان','recall-known','btn btn-good')}${button('با تردید','recall-almost','btn btn-warn')}${button('با راهنمایی','recall-assisted','btn btn-outline')}${button('یادم نیامد','recall-again','btn btn-bad')}</div>`:button('نمایش پاسخ','recall-reveal')}</div>`;
  return heading(quiz.reading?'درک مطلب و کلوز':'آزمون یادگرفته‌ها',`سؤال ${fa(quiz.index+1)} از ${fa(quiz.items.length)} · ${t}`)+`<div class="panel question-card"><span class="eyebrow">${esc(q.passageTitle||(q.origin==='assembled'?'مرور معنی واژه':t))}</span>${q.passage?`<div class="passage">${esc(q.passage)}</div>`:''}<p class="question-stem" ${q.origin==='assembled'?'style="direction:rtl;text-align:right;font-family:inherit"':''}>${esc(q.stem)}</p><div class="options">${q.options.map((option,index)=>`<button class="option ${quiz.answered?(index===q.correct?'correct':index===quiz.choice?'incorrect':''):''}" ${q.origin==='assembled'?'style="direction:rtl;text-align:right"':''} data-action="answer" data-choice="${index}" ${quiz.answered?'disabled':''}>${index+1}. ${esc(option)}</button>`).join('')}</div>${quiz.answered?`<div class="answer"><strong>${quiz.choice===q.correct?'درست بود ✓':'پاسخ درست: '+esc(q.options[q.correct])}</strong><div>${esc(q.explanation)}</div>${q.dependencies?.length?`<small>موضوع: ${esc(q.dependencies.map(id=>byId(id)?.word||byId(id)?.title||'').filter(Boolean).join('، '))}</small>`:''}</div><div class="rating">${button(quiz.index+1===quiz.items.length?'دیدن نتیجه':'سؤال بعد','quiz-next')}</div>`:''}</div>`;
}
function weakView() {
  const items=Object.values(progress).filter(item=>item.hard||item.streak===0&&item.wrong>0).sort((a,b)=>(b.wrong||0)-(a.wrong||0));
  return heading('نقاط نیازمند مرور','موارد فراموش‌شده و کارت‌های نشان‌گذاری‌شده.')+ (items.length?`<div class="list">${items.map(p=>{const item=byId(p.id);if(!item)return '';return `<div class="list-item"><div><strong>${esc(item.word||item.title)}</strong><small>${item.word?'واژه':'گرامر'} · خطا ${fa(p.wrong||0)} · مرور بعد ${date(p.due)}</small></div><button class="btn btn-soft btn-small" data-action="open-weak" data-id="${esc(p.id)}">مرور</button></div>`}).join('')}</div>`:empty('فعلاً موردی ثبت نشده','پس از مرور یا پاسخ نادرست، موارد اینجا نمایش داده می‌شوند.'));
}
function statsView() {
  const m=metrics();
  const types=[['vocab','واژگان'],['grammar','گرامر'],['reading','درک مطلب و کلوز']];
  const week=attempts.filter(item=>item.at>=Date.now()-7*86400000), prev=attempts.filter(item=>item.at>=Date.now()-14*86400000&&item.at<Date.now()-7*86400000);
  return heading('آمار پیشرفت','روند واقعی پاسخ‌های ثبت‌شده، نه تعداد فعالیت‌ها.')+`<div class="metrics">${metric('کل پاسخ‌ها',attempts.length,'همهٔ تمرین‌ها','▥')}${metric('دقت کل',percent(accuracy(attempts)),'بر اساس پاسخ‌ها','◎',true)}${metric('این هفت روز',percent(accuracy(week)),fa(week.length)+' پاسخ','↗',true)}${metric('هفت روز پیش',percent(accuracy(prev)),fa(prev.length)+' پاسخ','◷',true)}</div><div class="grid-two"><section class="panel"><h2>دقت روزانه</h2><p>هر ستون درصد پاسخ صحیح همان روز است.</p>${chart(7)}</section><section class="panel"><h2>عملکرد بر اساس موضوع</h2>${types.map(([key,label])=>{const data=attempts.filter(item=>item.type===key),v=accuracy(data);return `<div class="progress-label"><span>${label}</span><span>${percent(v)} · ${fa(data.length)} پاسخ</span></div><div class="bar"><span style="width:${v||0}%"></span></div>`}).join('')}<p>گرامر مسلط‌شده بر اساس مرورهای متوالی: ${fa(m.mastery)} مبحث.</p></section></div><div class="panel" style="margin-top:16px"><h2>برآورد آمادگی</h2>${attempts.length<20?'<p>هنوز حداقل ۲۰ پاسخ برای نشان دادن شاخص تمرین ندارید. برآورد پیشین حدود ۲۰ تا ۴۰٪ بود و بر آزمون استانداردشده مبتنی نبود.</p>':`<p>دقت ${fa(accuracy(attempts))}٪ در ${fa(attempts.length)} پاسخ برنامه، شاخص عملکرد همین تمرین‌هاست؛ نمونهٔ آزمون واقعی و نمایندهٔ کنکور نیست و نمی‌توان آن را درصد کنکور پیش‌بینی کرد.</p>`}<div class="alert">نوع سؤال، تکرار، دانش قبلی و کم‌بودن نمونه می‌توانند دقت برنامه را از نتیجهٔ واقعی کنکور متفاوت کنند.</div></div>`;
}
function settingsView(){const config=settings['github-config']?.value || {};return heading('تنظیمات و پشتیبان','پیشرفت محلی است و در صورت تنظیم با مخزن خصوصی همگام می‌شود.')+`<div class="grid-two"><section class="panel"><h2>پشتیبان‌گیری</h2><p>پیش از پاک‌کردن داده‌های مرورگر یا انتقال دستگاه، فایل پشتیبان را دانلود و در مکانی امن نگهداری کنید.</p><div class="rating" style="justify-content:start">${button('دریافت پشتیبان JSON','export')}${button('بازیابی و ادغام پشتیبان','import','btn btn-soft')}</div><input type="file" id="import-file" accept="application/json,.json" class="hide"><p>رکوردهای جدید اضافه می‌شوند؛ برای وضعیت یکسان، نسخهٔ جدیدتر حفظ می‌شود.</p></section><section class="panel"><h2>همگام‌سازی با GitHub</h2><p>یک مخزن خصوصی و کلید محدود به همان مخزن لازم است. کلید فقط در مرورگر این دستگاه ذخیره می‌شود و در پشتیبان صادرشده قرار نمی‌گیرد.</p><p class="alert">کلید در حافظهٔ مرورگر رمزگذاری نمی‌شود. هر اسکریپت مخرب روی همین سایت یا فرد دارای دسترسی به مرورگر می‌تواند به آن دست یابد؛ برای آن تاریخ انقضا بگذارید و از نسخهٔ مطمئن برنامه استفاده کنید.</p><div class="toolbar"><label>نام حساب <input class="input" id="github-owner" value="${esc(config.owner||'')}" autocomplete="off" dir="ltr"></label><label>نام مخزن خصوصی <input class="input" id="github-repo" value="${esc(config.repo||'')}" autocomplete="off" dir="ltr"></label><label>کلید دسترسی <input class="input" id="github-token" type="password" autocomplete="off" placeholder="${config.token?'برای حفظ کلید فعلی خالی بگذارید':'کلید GitHub'}" dir="ltr"></label></div><div class="rating" style="justify-content:start">${button('اتصال و همگام‌سازی','github-connect')}${config.token?button('همگام‌سازی اکنون','github-sync','btn btn-soft'):''}${config.token?button('حذف کلید از دستگاه','github-disconnect','btn btn-outline'):''}</div><p>آخرین همگام‌سازی موفق: ${date(settings['github-last-sync']?.value)}. تاریخچهٔ پاسخ‌ها ادغام می‌شود؛ در تعارض وضعیت یک کارت، آخرین تغییر بر اساس ساعت دستگاه انتخاب می‌شود و نسخه‌های قبلی در مخزن حفظ می‌شوند.</p></section><section class="panel"><h2>نصب و نگهداری</h2><p>پس از نخستین بارگذاری، فایل‌های برنامه روی مرورگر ذخیره می‌شوند. مرورگر ممکن است داده‌های سایت را پاک کند؛ پشتیبان مستقل تهیه کنید.</p><div class="rating" style="justify-content:start">${installEvent?button('نصب برنامه','install'):''}${button('درخواست ذخیره‌سازی پایدار','persist','btn btn-outline')}</div><p>روی تلفن برنامه را از نشانی HTTPS باز و نصب کنید.</p></section></div>`}

function queueSync() {
  if (!settings['github-config']?.value?.token) return;
  if (syncing) {syncAgain=true;return;}
  clearTimeout(syncTimer);
  syncTimer=setTimeout(()=>runSync().catch(error=>message('همگام‌سازی انجام نشد: '+error.message)),3000);
}
async function runSync(config=settings['github-config']?.value, saveConfig=false) {
  if (!config?.token) throw new Error('ابتدا اتصال GitHub را تنظیم کنید.');
  if (syncing) {syncAgain=true;return;}
  syncing=true;
  try {
    const local=await backup(db);
    if (!settings['github-before-sync']) {
      const snapshot={id:'github-before-sync',value:local,updatedAt:Date.now()};
      await put(db,'settings',snapshot);settings[snapshot.id]=snapshot;
    }
    const merged=await syncGithub(config,{progress:local.stores.progress,attempts:local.stores.attempts});
    await restoreMerge(db,{format:'vazherah-backup',schema:local.schema,stores:{progress:merged.progress,attempts:merged.document.attempts,settings:[]}});
    if(saveConfig) await put(db,'settings',{id:'github-config',value:config,updatedAt:Date.now()});
    await put(db,'settings',{id:'github-last-sync',value:Date.now(),updatedAt:Date.now()});
    await refresh();render();message('همگام‌سازی انجام شد.');
  } finally {
    syncing=false;
    if(syncAgain){syncAgain=false;queueSync();}
  }
}

function render(){
  const route=currentRoute(); document.querySelector('#page-title').textContent=titles[route];
  document.querySelectorAll('.nav a').forEach(link=>link.classList.toggle('active',link.dataset.route===route));
  app.innerHTML=route==='dashboard'?dashboard():route==='cards'?cardsView():route==='grammar'?grammarView():route==='techniques'?techniquesView():route==='weak'?weakView():route==='stats'?statsView():route==='settings'?settingsView():quiz && quiz.reading===(route==='reading')?quizView():quizHome(route==='reading');
}
async function saveReview(id,grade) {
  const record={...schedule(progress[id]||{},grade),id}; await put(db,'progress',record); progress[id]=record;
  queueSync();
  const total=Object.values(progress).filter(item=>item.seen).length;
  if(total && total%10===0&&!settings[`prompt-${total}`]) {
    const item={id:`prompt-${total}`,value:true,updatedAt:Date.now()};await put(db,'settings',item);settings[item.id]=item;
    message('دوست دارید از مطالب یادگرفته‌شده آزمون بدهید؟ بخش آزمون را باز کنید.');
  }
}
async function answer(choice){
  if(!quiz||quiz.answered||quiz.busy)return;
  quiz.busy=true; const q=quiz.items[quiz.index],correct=choice===q.correct,now=Date.now();
  const target=q.type==='vocab'?(q.targetId||q.dependencies[0]):q.type==='grammar'?q.dependencies[0]:null;
  const updated=target&&progress[target]?{...schedule(progress[target],correct?'known':'again',now),id:target}:null;
  const attempt={id:globalThis.crypto?.randomUUID?.()||`${now}-${Math.random()}`,questionId:q.id,type:q.type,choice,correct,at:now,targetId:target||null};
  try{await recordAttempt(db,attempt,updated);attempts.push(attempt);if(updated)progress[target]=updated;quiz.answered=true;quiz.choice=choice;if(correct)quiz.correct++;render();queueSync();}finally{quiz.busy=false;}
}
async function answerRecall(rating) {
  if(!quiz||quiz.busy||!quiz.revealed)return;
  quiz.busy=true;
  const q=quiz.items[quiz.index],now=Date.now(),grade=rating==='assisted'?'almost':rating;
  const updated={...schedule(progress[q.targetId]||{},grade,now),id:q.targetId};
  const attempt={id:globalThis.crypto?.randomUUID?.()||`${now}-${Math.random()}`,questionId:q.id,type:'vocab',correct:rating!=='again',confidence:rating,at:now,targetId:q.targetId};
  try {await recordAttempt(db,attempt,updated);progress[q.targetId]=updated;attempts.push(attempt);quiz.ratings[rating]++;if(attempt.correct)quiz.correct++;quiz.index++;quiz.revealed=false;render();queueSync();} finally {quiz.busy=false;}
}
async function action(event){
  const node=event.target.closest('[data-action]');if(!node)return;
  const act=node.dataset.action;
  if(act==='filter'){filter=node.dataset.value;currentCard=null;flipped=false;render();}
  else if(act==='flip'){flipped=Math.min(2,Number(flipped)+1);render();}
  else if(act==='next-card'){chooseCard(filteredCards(),true);flipped=false;render();}
  else if(act==='hard'){const p={...(progress[currentCard]||{}),id:currentCard,hard:!progress[currentCard]?.hard,updatedAt:Date.now()};await put(db,'progress',p);progress[currentCard]=p;render();queueSync();}
  else if(act==='speak'){const card=byId(currentCard);if('speechSynthesis'in window){const utterance=new SpeechSynthesisUtterance(card.word);utterance.lang='en-US';speechSynthesis.cancel();speechSynthesis.speak(utterance);}else message('تلفظ در این مرورگر در دسترس نیست.');}
  else if(act.startsWith('rate-')){await saveReview(currentCard,act.slice(5));chooseCard(filteredCards(),true);flipped=false;render();}
  else if(act==='lesson'){lessonId=node.dataset.id;render();}
  else if(act==='technique'){techniqueId=node.dataset.id;render();}
  else if(act.startsWith('grammar-')){await saveReview(lessonId,act.slice(8));message('وضعیت یادگیری ذخیره شد.');render();}
  else if(act==='start-quiz')startQuiz(false);
  else if(act==='start-grammar')startQuiz(false,true);
  else if(act==='start-reading')startQuiz(true);
  else if(act==='recall-reveal'){quiz.revealed=true;render();}
  else if(act.startsWith('recall-'))await answerRecall(act.slice(7));
  else if(act==='answer')await answer(Number(node.dataset.choice));
  else if(act==='quiz-next'){quiz.index++;quiz.answered=false;quiz.choice=null;render();}
  else if(act==='quiz-home'){quiz=null;render();}
  else if(act==='open-weak'){const item=byId(node.dataset.id);if(item?.word){filter='all';category='all';search='';currentCard=item.id;flipped=false;location.hash='cards';}else if(item){lessonId=item.id;location.hash='grammar';}}
  else if(act==='export'){const data=await backup(db),blob=new Blob([JSON.stringify(data,null,2)],{type:'application/json'}),url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download=`vazherah-backup-${new Date().toISOString().slice(0,10)}.json`;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);message('فایل پشتیبان آماده شد.');}
  else if(act==='import')document.querySelector('#import-file').click();
  else if(act==='github-connect'){const config={owner:document.querySelector('#github-owner').value.trim(),repo:document.querySelector('#github-repo').value.trim(),token:document.querySelector('#github-token').value.trim()||settings['github-config']?.value?.token||''};await runSync(config,true);}
  else if(act==='github-sync')await runSync();
  else if(act==='github-disconnect'){if(syncing)throw new Error('ابتدا پایان همگام‌سازی جاری را صبر کنید.');clearTimeout(syncTimer);const item={id:'github-config',value:null,updatedAt:Date.now()};await put(db,'settings',item);settings[item.id]=item;render();message('کلید از تنظیمات این دستگاه حذف شد.');}
  else if(act==='persist'){const ok=await navigator.storage?.persist?.();message(ok?'ذخیره‌سازی پایدار فعال است.':'مرورگر ذخیره‌سازی پایدار را تضمین نکرد؛ پشتیبان بگیرید.');}
  else if(act==='install'&&installEvent){await installEvent.prompt();installEvent=null;render();}
}
app.addEventListener('click',event=>action(event).catch(error=>message('خطا: '+error.message)));
app.addEventListener('keydown',event=>{if((event.key==='Enter'||event.key===' ')&&event.target.dataset.action==='flip'){event.preventDefault();event.target.click();}});
app.addEventListener('input',event=>{if(event.target.id==='card-search'){search=event.target.value;currentCard=null;flipped=false;const start=event.target.selectionStart;render();const input=document.querySelector('#card-search');input.focus();input.setSelectionRange(start,start);}});
app.addEventListener('change',async event=>{try{
  if(event.target.id==='card-category'){category=event.target.value;currentCard=null;flipped=false;render();}
  if(event.target.id==='review-grade'){reviewGrade=event.target.value;currentCard=null;flipped=false;render();}
  if(event.target.id==='quiz-mode'){quizMode=event.target.value;render();}
  if(event.target.id==='import-file'&&event.target.files[0]){const file=event.target.files[0];if(file.size>10*1024*1024)throw new Error('فایل بیش از ۱۰ مگابایت است.');const data=JSON.parse(await file.text());await restoreMerge(db,data);await refresh();render();queueSync();message('پشتیبان با اطلاعات موجود ادغام شد.');}
}catch(error){message('خطا: '+error.message);}});
window.addEventListener('hashchange',()=>{quiz=null;document.querySelector('.sidebar').classList.remove('open');render();});
document.querySelector('#menu').addEventListener('click',()=>document.querySelector('.sidebar').classList.toggle('open'));
document.querySelector('#theme-toggle').addEventListener('click',async()=>{const item={id:'theme',value:document.documentElement.classList.contains('dark')?'light':'dark',updatedAt:Date.now()};await put(db,'settings',item);settings.theme=item;document.documentElement.classList.toggle('dark',item.value==='dark');});
window.addEventListener('beforeinstallprompt',event=>{event.preventDefault();installEvent=event;if(currentRoute()==='settings')render();});
function network(){document.querySelector('#network').textContent=navigator.onLine?'● آنلاین':'● آفلاین';}
window.addEventListener('online',()=>{network();queueSync();});window.addEventListener('offline',network);
try{
  db=await openDB();const [response,astraResponse]=await Promise.all([fetch('./content.json'),fetch('./astra-content.json')]);if(!response.ok||!astraResponse.ok)throw new Error('محتوای آموزشی بارگذاری نشد.');content=await response.json();astra=await astraResponse.json();await refresh();network();render();queueSync();
  if('serviceWorker'in navigator)navigator.serviceWorker.register('./sw.js').catch(()=>message('ذخیرهٔ آفلاین فعال نشد؛ نشانی HTTPS یا localhost را بررسی کنید.'));
}catch(error){app.innerHTML=`<div class="panel"><h2>برنامه آماده نشد</h2><p>${esc(error.message)}</p><p>برنامه را از طریق سرور محلی باز کنید و اجازهٔ ذخیره‌سازی مرورگر را بررسی کنید.</p></div>`;}
