(() => {
  if (window.__e8am45) return; window.__e8am45 = true;
  const norm = s => String(s || '').replace(/\s+/g, ' ').trim().toLowerCase();
  const visible = e => !!(e && e.getClientRects().length && getComputedStyle(e).visibility !== 'hidden' && getComputedStyle(e).display !== 'none');
  const label = e => (e.innerText || e.textContent || e.value || '').trim();
  const clickables = () => [...document.querySelectorAll('button,[role="button"],input[type="button"],input[type="submit"]')].filter(visible);
  const cleanOption = s => norm(s).replace(/^\s*[abcd][\s.:)\-]*/, '');
  function vocabPairs() {
    const out = new Map();
    const add = (a,b) => {
      a=String(a||'').replace(/\s+/g,' ').trim(); b=String(b||'').replace(/\s+/g,' ').trim();
      if (!a || !b || a.length>90 || b.length>240) return;
      // Keep the English side compact and avoid treating whole paragraphs as vocabulary.
      if (!/[a-z]/i.test(a) || !/[\p{L}]/u.test(b) || a.split(/\s+/).length>8) return;
      if (/^(a|an|the|english|vietnamese|từ|nghĩa|từ vựng)$/i.test(a)) return;
      const k=norm(a); if(!out.has(k)) out.set(k,{word:a,meaning:b});
    };
    // Structured tables are the most reliable source.
    for (const tr of document.querySelectorAll('tr')) {
      const cells=[...tr.querySelectorAll('th,td')].map(x=>label(x)).filter(Boolean);
      if(cells.length>=2) add(cells[0],cells.slice(1).join(' — '));
    }
    // Definition lists and common two-column/card layouts.
    for (const dl of document.querySelectorAll('dl')) {
      const terms=[...dl.querySelectorAll('dt')], defs=[...dl.querySelectorAll('dd')];
      for(let i=0;i<Math.min(terms.length,defs.length);i++) add(label(terms[i]),label(defs[i]));
    }
    for (const el of document.querySelectorAll('li,[class*="vocab" i],[class*="word" i],[class*="term" i],[class*="item" i]')) {
      if(!visible(el)) continue;
      const children=[...el.children].filter(visible).map(label).filter(Boolean);
      if(children.length>=2 && children.length<=4) add(children[0],children.slice(1).join(' — '));
    }
    // Text rows commonly rendered as "word — meaning", "word: meaning", or tab-separated.
    const lines=(document.body?.innerText||'').split(/\n+/).map(x=>x.trim()).filter(Boolean);
    for(const line of lines) {
      const m=line.match(/^([A-Za-z][A-Za-z'’ -]{0,65})\s*(?:\t+|\s+[—–-]\s+|\s*:\s+)(.+)$/);
      if(m) add(m[1],m[2]);
    }
    return [...out.values()];
  }
  const stripPOS = s => String(s||'').replace(/\b(?:n|v|adj|adv|phr|n phr|v phr|adj phr|prep|conj|pron|det)\b\.?/gi,' ').replace(/[()[\]{}]/g,' ').replace(/\s+/g,' ').trim();
  const normMeaning = s => norm(stripPOS(s)).normalize('NFD').replace(/[\u0300-\u036f]/g,'').replace(/đ/g,'d').replace(/[^a-z0-9\s]/g,' ').replace(/\s+/g,' ').trim();
  function wordForms(word) {
    const w=norm(word).replace(/[^a-z' -]/g,'').trim();
    const set=new Set([w]);
    for(const x of [w.replace(/ies$/,'y'),w.replace(/es$/,''),w.replace(/s$/,''),w.replace(/ed$/,''),w.replace(/ing$/,''),w.replace(/ied$/,'y')]) if(x && x.length>=3) set.add(x);
    if(w.endsWith('ing') && w.length>5) set.add(w.slice(0,-3));
    if(w.endsWith('ed') && w.length>4) set.add(w.slice(0,-2));
    return [...set].filter(Boolean);
  }
  function findVocabAnswer(s, bankVocab) {
    const q=norm(s.question);
    const entries=(bankVocab||[]).filter(v=>v && v.word && v.meaning);
    const matches=entries.map(v=>({v,forms:wordForms(v.word)}))
      .filter(x=>x.forms.some(f=>new RegExp('(^|[^a-z])'+f.replace(/[.*+?^${}()|[\\]\\]/g,'\\$&')+'([^a-z]|$)','i').test(q)))
      .sort((a,b)=>Math.max(...b.forms.map(x=>x.length))-Math.max(...a.forms.map(x=>x.length)));
    if(!matches.length) return null;
    const bestLen=Math.max(...matches.map(x=>Math.max(...x.forms.map(f=>f.length))));
    const best=matches.filter(x=>Math.max(...x.forms.map(f=>f.length))===bestLen);
    if(best.length!==1) return null;
    const target=normMeaning(best[0].v.meaning);
    if(!target) return null;
    const score=text=>{
      const t=normMeaning(cleanOption(text));
      if(!t) return 0;
      if(t===target || t.includes(target) || target.includes(t)) return 1;
      const a=new Set(target.split(' ').filter(x=>x.length>1));
      const b=new Set(t.split(' ').filter(x=>x.length>1));
      if(!a.size || !b.size) return 0;
      let common=0; for(const x of a) if(b.has(x)) common++;
      return common/Math.max(a.size,b.size);
    };
    const ranked=s.options.map((o,i)=>({o,i,score:score(o.text)})).sort((a,b)=>b.score-a.score);
    if(!ranked.length || ranked[0].score<0.8 || (ranked[1] && ranked[0].score-ranked[1].score<0.2)) return null;
    return {index:ranked[0].o.index,label:ranked[0].o.label,word:best[0].v.word,meaning:best[0].v.meaning};
  }
  async function aiAnswer(s, vocab) {
    return new Promise(resolve => {
      chrome.runtime.sendMessage({type:'E8_AI_SOLVE', provider:activeProvider, question:s.question, options:s.options.map(o=>({label:o.label,text:o.text})), vocab}, response => {
        if (chrome.runtime.lastError) return resolve({ok:false,error:chrome.runtime.lastError.message});
        resolve(response || {ok:false,error:'Không nhận được phản hồi AI.'});
      });
    });
  }
  function scan() {
    if (!document.body) return {ok:false,error:'Trang chưa tải xong'};
    const els = clickables();
    const rows = els.map((el, actualIndex) => ({el,actualIndex,text:label(el)})).filter(x => x.text && x.text.length < 300);
    const opts = rows.filter(x => /^\s*[abcd](?:[\s.:)\-]|$)/i.test(x.text)).slice(0, 8);
    const bodyText = (document.body.innerText || '').replace(/\r/g,'');
    const lines = bodyText.split('\n').map(x=>x.trim()).filter(Boolean);
    const optionStart = opts.length ? bodyText.indexOf(opts[0].text) : -1;
    let question = '';
    if (optionStart >= 0) {
      const before = bodyText.slice(Math.max(0, optionStart - 700), optionStart);
      question = before.split('\n').map(x=>x.trim()).filter(Boolean).slice(-8).join(' ');
      question = question.replace(/^(quay lại|back)\s*/i,'').trim();
    } else question = lines.slice(0, 10).join(' ');
    const progress = lines.find(x => /^\d+\s*\/\s*\d+$/.test(x)) || '';
    const title = lines.find(x => /nhóm\s*\d|trắc nghiệm|luyện thông thạo/i.test(x)) || document.title;
    const options = opts.map(x => ({label:(x.text.match(/^\s*([abcd])/i)||[])[1]?.toUpperCase() || '',text:x.text,index:x.actualIndex,disabled:!!x.el.disabled || x.el.getAttribute('aria-disabled')==='true'}));
    const next = rows.find(x => /^(tiếp|câu tiếp|next|tiếp tục|kiểm tra|hoàn thành)$/i.test(norm(x.text)));
    return {ok:true,url:location.href,title,progress,question,options,hasNext:!!next};
  }
  function clickIndex(index) {
    const el = clickables()[index];
    if (!el || el.disabled || el.getAttribute('aria-disabled')==='true') return {ok:false,error:'Nút đáp án không khả dụng'};
    el.click(); return {ok:true};
  }
  function next() {
    const el = clickables().find(e => /^(tiếp|câu tiếp|next|tiếp tục|kiểm tra|hoàn thành)$/i.test(norm(label(e))));
    if (!el) return {ok:false,error:'Không tìm thấy nút chuyển câu'};
    el.click(); return {ok:true};
  }
  let stopped = true, paused = false, running = false, activeProvider = 'gemini';
  const sleep = ms => new Promise(r=>setTimeout(r,ms));
  const keyFor = s => norm(s.question)+'||'+s.options.map(o=>cleanOption(o.text)).join('|');
  const status = message => chrome.runtime.sendMessage({type:'E8_STATUS',message}).catch(()=>{});
  const waitFor = async (predicate, timeout=18000, interval=180) => {
    const until=Date.now()+timeout;
    while(Date.now()<until && !stopped){
      try { const v=predicate(); if(v) return v; } catch {}
      await sleep(interval);
    }
    return null;
  };
  function groupQuizTargets() {
    const pool=[...document.querySelectorAll('button,[role="button"],a,[onclick],[tabindex]')].filter(visible);
    const out=[];
    for(const el of pool){
      const own=norm(label(el));
      if(!/(trắc nghiệm|luyện tập|quiz)/i.test(own)) continue;
      let card=el;
      for(let depth=0;depth<10&&card;depth++,card=card.parentElement){
        const t=card.innerText||card.textContent||'';
        const m=t.match(/Nhóm\s*([1-4])(?!\d)/i);
        if(m && t.length<1400){out.push({group:Number(m[1]),button:el,card});break;}
      }
    }
    return out;
  }
  function groupMenu() {
    const text=document.body?.innerText||'';
    const groups=[...new Set([...text.matchAll(/Nhóm\s*([1-4])(?!\d)/gi)].map(m=>Number(m[1])))].sort((a,b)=>a-b);
    const targets=groupQuizTargets();
    if(groups.length===4 && [1,2,3,4].every(n=>targets.some(x=>x.group===n))) return {groups,buttons:targets};
    return null;
  }
  function clickGroupQuiz(groupNo) {
    const target=groupQuizTargets().find(x=>x.group===groupNo);
    if(target){(target.button||target.card).click();return true;}
    const pool=[...document.querySelectorAll('button,[role="button"],a,[onclick],[tabindex]')].filter(visible);
    const card=pool.find(el=>{const t=el.innerText||el.textContent||'';return new RegExp(`Nhóm\\s*${groupNo}(?!\\d)`,'i').test(t)&&/trắc nghiệm|luyện tập|quiz/i.test(t)&&t.length<1400;});
    if(card){card.click();return true;}
    return false;
  }
  function backToGroups() {
    const candidates=clickables();
    const b=candidates.find(e=>/^(về bài|quay lại|←|trở về|về nhóm|danh sách nhóm)$/i.test(norm(label(e))));
    if(b){b.click();return true;}
    const links=[...document.querySelectorAll('a,[role="button"]')].filter(visible);
    const a=links.find(e=>/^(về bài|quay lại|trở về|danh sách nhóm)$/i.test(norm(label(e))));
    if(a){a.click();return true;}
    return false;
  }
  async function solveCurrentQuiz(bank,vocab,provider,rounds) {
    let questionCount=0;
    for(let n=0;n<180&&!stopped;n++){
      while(paused&&!stopped) await sleep(200);
      if(stopped) return {done:false};
      const s=scan();
      if(s.options.length<2){
        const menu=groupMenu();
        if(menu) return {done:true,questions:questionCount};
        // End/result page: let the lesson app finish recording the score/mastery
        // before leaving the result screen. The result heading and summary must
        // remain visible for a short settling period.
        const resultVisible = /không sai từ nào|điểm|làm lại lượt này|về bài/i.test(document.body?.innerText||'');
        if(resultVisible) await sleep(2200);
        if(backToGroups()){
          const m=await waitFor(()=>groupMenu(),12000);
          if(m) return {done:true,questions:questionCount};
        }
        await sleep(250); continue;
      }
      const qkey=keyFor(s);
      let entry=bank[qkey];
      if(!entry||!Number.isInteger(entry.index)) entry=findVocabAnswer(s,vocab);
      if(!entry||!Number.isInteger(entry.index)){
        const cached=aiCache.get(qkey);
        if(cached) entry=cached;
        else {
          status(`Nhóm đang làm · câu ${s.progress||questionCount+1}: AI đang giải…`);
          const ai=await aiAnswer(s,vocab);
          if(!ai.ok){status('AI không dùng được: '+ai.error+'\nĐã dừng để tránh chọn sai.');return {done:false};}
          if(ai.confidence<0.85){status(`AI chưa đủ chắc chắn (${Math.round(ai.confidence*100)}%). Đã dừng.`);return {done:false};}
          const match=s.options.find(o=>o.label.toUpperCase()===ai.label);
          if(!match){status('AI trả về đáp án không hợp lệ. Đã dừng.');return {done:false};}
          entry={index:match.index,label:match.label,source:'AI'};
          aiCache.set(qkey,entry);
        }
      }
      const chosen=s.options.find(o=>o.index===entry.index);
      if(!chosen||chosen.disabled){status('Đáp án không còn khớp với giao diện. Đã dừng.');return {done:false};}
      const c=clickIndex(entry.index);if(!c.ok){status(c.error);return {done:false};}
      questionCount++;
      status(`Đã chọn ${chosen.label||'đáp án'}${entry.source==='AI'?' (AI)':''} · ${s.progress||`câu ${questionCount}`}`);
      // Poll for the next question instead of sleeping a fixed 1.8 seconds.
      const changed=await waitFor(()=>{
        const a=scan();
        return groupMenu() || keyFor(a)!==qkey || a.progress!==s.progress;
      },6500,120);
      if(!changed){
        // Some versions reveal a separate Next/Finish button after selecting.
        const nx=next();
        if(!nx.ok){status('Đã chọn đáp án nhưng trang không chuyển câu.');return {done:false};}
        await sleep(250);
      }
      if(groupMenu()) return {done:true,questions:questionCount};
    }
    return {done:false,questions:questionCount};
  }
  const aiCache=new Map();
  async function autorun(bank,vocab=[],max=300,provider='gemini') {
    if(running)return;stopped=false;paused=false;running=true;activeProvider=provider;
    const rounds={1:0,2:0,3:0,4:0};
    try{
      let group=1;
      for(let safety=0;safety<24&&!stopped;safety++){
        while(paused&&!stopped) await sleep(200);
        if(stopped)break;
        let menu=groupMenu();
        if(!menu){
          // Wait for the app to finish rendering or return to the group selector.
          menu=await waitFor(()=>groupMenu(),10000,200);
        }
        if(!menu){status('Không nhận diện được màn hình 4 nhóm. Hãy quay về danh sách Nhóm 1–4 rồi bấm Start.');break;}
        while(group<=4&&rounds[group]>=3)group++;
        if(group>4){
          status('Đã hoàn thành 3 lượt trắc nghiệm ở cả 4 nhóm. Đang tìm nút Qua từ vựng 5…');
          const go=await waitFor(()=>clickables().find(e=>/qua\s*từ\s*vựng\s*5/i.test(norm(label(e)))),5000,150);
          if(go){go.scrollIntoView({behavior:'instant',block:'center'});go.click();status('Đã hoàn thành 12 lượt trắc nghiệm và bấm Qua từ vựng 5.');}
          else status('Đã hoàn thành 12 lượt trắc nghiệm nhưng không tìm thấy nút “Qua từ vựng 5”. Hãy kiểm tra trang.');
          break;
        }
        status(`Đang vào Nhóm ${group} · lượt ${rounds[group]+1}/3…`);
        if(!clickGroupQuiz(group)){
          status(`Không tìm thấy nút Trắc nghiệm của Nhóm ${group}. Đã dừng.`);break;
        }
        const entered=await waitFor(()=>{const a=scan();return a.options.length>=2?a:null;},12000,150);
        if(!entered){status(`Không vào được trắc nghiệm Nhóm ${group}. Đã dừng.`);break;}
        const result=await solveCurrentQuiz(bank,vocab,provider,rounds);
        if(!result.done){if(!stopped)status(`Nhóm ${group} chưa hoàn tất lượt. Đã dừng để tránh chạy sai.`);break;}
        rounds[group]++;
        status(`Hoàn thành Nhóm ${group}: ${rounds[group]}/3 lượt.`);
        // Ensure the group selector is visible before starting the next round.
        const returned=groupMenu()||await waitFor(()=>groupMenu(),12000,180);
        if(!returned){status('Đã xong lượt nhưng không quay về danh sách nhóm được. Đã dừng.');break;}
      }
      if(stopped)status('Đã dừng.');
    }finally{running=false;}
  }
  chrome.runtime.onMessage.addListener((m, sender, reply) => {
    if(m?.type==='E8_SCAN') reply(scan());
    else if(m?.type==='E8_VOCAB_SCAN') reply({ok:true,pairs:vocabPairs(),url:location.href});
    else if(m?.type==='E8_GROUP_MENU') reply({ok:!!groupMenu(),menu:groupMenu(),url:location.href});
    else if(m?.type==='E8_CLICK') reply(clickIndex(m.index));
    else if(m?.type==='E8_START'){autorun(m.bank||{},m.vocab||[],m.limit||300,m.provider||'gemini');reply({ok:true});}
    else if(m?.type==='E8_PAUSE'){paused=!paused;reply({ok:true,paused});status(paused?'Đã tạm dừng.':'Tiếp tục chạy.');}
    else if(m?.type==='E8_STOP'){stopped=true;paused=false;reply({ok:true});}
    return true;
  });
})();
