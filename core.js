export const DAY = 86400000;
export function isHighPriority(card) { return Number(card.frequency) >= 5; }
export function selectVocabulary(cards, progress, {filter='due', category='all', search='', grade='all', now=Date.now()}={}) {
  const query=search.toLowerCase();
  const group=cards.filter(card => (category==='all'||card.category===category) &&
    (!query||`${card.word} ${card.meaning}`.toLowerCase().includes(query)) &&
    (filter!=='priority'||isHighPriority(card)));
  const remaining=group.filter(card=>!progress[card.id]?.seen&&!progress[card.id]?.retired).length;
  const matching=group.filter(card=>{
    const state=progress[card.id]||{};
    if (filter==='retired') return !!state.retired;
    if (state.retired) return false;
    if (filter==='priority'||filter==='new') return !state.seen;
    if (filter==='due') return !!state.seen && state.due<=now;
    if (filter==='forgotten') return !!state.seen && (state.streak===0||state.wrong>state.right);
    if (filter==='hard') return !!state.hard;
    return ['all','random','frequency'].includes(filter);
  });
  const gradeCounts={known:0,almost:0,again:0,unknown:0,hard:0};
  for (const card of matching) {
    const state=progress[card.id]||{};
    if (['known','almost','again'].includes(state.lastGrade)) gradeCounts[state.lastGrade]++;
    else gradeCounts.unknown++;
    if (state.hard) gradeCounts.hard++;
  }
  const list=matching.filter(card=>grade==='all'||(grade==='hard'?progress[card.id]?.hard:progress[card.id]?.lastGrade===grade));
  if (filter==='frequency') list.sort((first,second)=>(second.frequency||0)-(first.frequency||0));
  if (filter==='due') list.sort((first,second)=>(progress[first.id]?.due||0)-(progress[second.id]?.due||0));
  return {list, total:group.length, remaining, gradeCounts};
}
export function schedule(old = {}, grade, now = Date.now()) {
  if (grade === 'retire') return { ...old, seen:true, retired:true, lastGrade:'retire', last:now, due:0, updatedAt:now };
  const streak = grade === 'again' ? 0 : (old.streak || 0) + 1;
  let interval = grade === 'again' ? 10 / 1440 : grade === 'almost' ? 1 : Math.max(1, Math.min(180, (old.interval || 0.5) * 2.2));
  if (grade === 'known' && !old.seen) interval = 3;
  return { ...old, seen: true, retired:false, lastGrade:grade, last: now, due: now + interval * DAY, interval, streak,
    reviews: (old.reviews || 0) + 1, right: (old.right || 0) + (grade === 'known' ? 1 : 0),
    wrong: (old.wrong || 0) + (grade === 'again' ? 1 : 0), updatedAt: now };
}
export function eligible(question, progress, mode = 'learned', now = Date.now()) {
  if (question.type === 'reading' || !question.dependencies?.length) return false;
  if (!question.dependencies.every(id => progress[id]?.seen)) return false;
  if (question.type === 'vocab' && question.dependencies.some(id => progress[id]?.retired)) return false;
  if (mode === 'problem' && !question.dependencies.some(id => ['almost','again'].includes(progress[id]?.lastGrade))) return false;
  if (mode === 'weak') return question.dependencies.some(id => (progress[id]?.wrong || 0) > (progress[id]?.right || 0) || progress[id]?.hard);
  if (mode === 'due') return question.dependencies.some(id => (progress[id]?.due || Infinity) <= now);
  return true;
}
export function selectedProgress(records, cards, legacyIdMap) {
  const valid = new Set(cards.map(card => card.id));
  const result = new Map(), removed = [];
  for (const record of records) {
    const target = Object.hasOwn(legacyIdMap, record.id) ? legacyIdMap[record.id] : record.id;
    if (record.id.startsWith('v-') && (!target || !valid.has(target))) { removed.push(record); continue; }
    const updated = {...record, id:target};
    const previous = result.get(target);
    if (!previous || Number(updated.updatedAt || 0) > Number(previous.updatedAt || 0)) result.set(target, updated);
  }
  return {records:[...result.values()], removed};
}
export function studyCards(cards, progress, mode='learned', now=Date.now()) {
  return cards.filter(card => {
    const state=progress[card.id];
    if (!state?.seen || state.retired) return false;
    if (mode==='problem') return ['almost','again'].includes(state.lastGrade);
    if (mode==='weak') return state.hard || state.lastGrade==='again' || (state.wrong||0)>(state.right||0);
    if (mode==='due') return state.due <= now;
    return true;
  });
}
export function accuracy(attempts) {
  return attempts.length ? Math.round(100 * attempts.filter(attempt => attempt.correct).length / attempts.length) : null;
}
export function dayKey(time) {
  const date = new Date(time);
  return `${date.getFullYear()}-${String(date.getMonth()+1).padStart(2,'0')}-${String(date.getDate()).padStart(2,'0')}`;
}
