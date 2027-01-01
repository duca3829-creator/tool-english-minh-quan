// V8 AI adapter: explicit provider routing; no Gemini key is ever sent to OpenAI.
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message?.type !== 'E8_AI_SOLVE') return;
  (async () => {
    const { e8Provider = 'gemini' } = await chrome.storage.local.get('e8Provider');
    const provider = message.provider || e8Provider;
    const keyName = provider === 'openai' ? 'e8OpenAiApiKey' : 'e8GeminiApiKey';
    const stored = await chrome.storage.local.get(keyName);
    const apiKey = String(stored[keyName] || '').trim();
    if (!apiKey) throw new Error(provider === 'openai' ? 'Chưa lưu OpenAI API key.' : 'Chưa lưu Gemini API key. Chọn Google Gemini rồi lưu key trước.');
    const question = String(message.question || '').slice(0, 1800);
    const options = Array.isArray(message.options) ? message.options.slice(0, 8).map(o => ({label:String(o.label||'').slice(0,8), text:String(o.text||'').slice(0,500)})) : [];
    const vocab = Array.isArray(message.vocab) ? message.vocab.slice(0, 80).map(v => `${String(v.word||'').slice(0,80)} — ${String(v.meaning||'').slice(0,160)}`).join('\n') : '';
    if (!question || options.length < 2) throw new Error('Thiếu nội dung câu hỏi hoặc lựa chọn.');
    const prompt = `Giải nhanh câu trắc nghiệm tiếng Anh lớp 8. Chỉ chọn 1 nhãn có trong lựa chọn. Ưu tiên đối chiếu ngân hàng từ vựng; nếu không đủ chắc, confidence < 0.85. Không tự tạo nhãn. Trả JSON ngắn.\n\nCÂU HỎI:\n${question}\n\nLỰA CHỌN:\n${options.map(o=>`${o.label}: ${o.text}`).join('\n')}\n\nNGÂN HÀNG TỪ VỰNG:\n${vocab}\n\nTrả duy nhất JSON: {"label":"A","confidence":0.0,"reason":"ngắn gọn"}`;
    let response, data, content;
    if (provider === 'gemini') {
      // Google AI Studio Gemini API key -> Gemini Developer API Interactions REST endpoint.
      // Do not call Vertex/Agent Platform: an AI Studio key is not a Vertex credential.
      response = await fetch('https://generativelanguage.googleapis.com/v1beta/interactions', {
        method:'POST',
        headers:{'Content-Type':'application/json','x-goog-api-key':apiKey},
        body:JSON.stringify({model:'gemini-3.5-flash-lite',input:prompt,store:false})
      });
      data = await response.json().catch(()=>({}));
      if (!response.ok) {
        const msg=data?.error?.message || `Gemini Interactions API lỗi HTTP ${response.status}`;
        if (response.status===401 || response.status===403) throw new Error(`Gemini AI Studio từ chối key (HTTP ${response.status}): ${msg}. Hãy tạo key tại Google AI Studio và kiểm tra key thuộc Gemini API.`);
        if (response.status===404) throw new Error(`Không tìm thấy model/endpoint Gemini: ${msg}. Model đang dùng: gemini-3.5-flash-lite.`);
        if (response.status===429) throw new Error(`Gemini đã chạm giới hạn lượt gọi/quota: ${msg}`);
        throw new Error(msg);
      }
      const steps=Array.isArray(data?.steps)?data.steps:[];
      const outputs=steps.filter(step=>step?.type==='model_output').flatMap(step=>Array.isArray(step.content)?step.content:[]);
      content=outputs.filter(part=>part?.type==='text' || typeof part?.text==='string').map(part=>part.text||'').join('');
      if (!content && typeof data?.output_text==='string') content=data.output_text;
    } else if (provider === 'openai') {
      response = await fetch('https://api.openai.com/v1/chat/completions', {
        method:'POST',headers:{'Content-Type':'application/json','Authorization':`Bearer ${apiKey}`},
        body:JSON.stringify({model:'gpt-4.1-mini',temperature:0,response_format:{type:'json_object'},messages:[{role:'system',content:'Chỉ trả JSON hợp lệ.'},{role:'user',content:prompt}]})
      });
      data=await response.json().catch(()=>({}));
      if(!response.ok) throw new Error(data?.error?.message || `OpenAI API lỗi HTTP ${response.status}`);
      content=data?.choices?.[0]?.message?.content;
    } else throw new Error('Nhà cung cấp AI không hợp lệ.');
    if (!content) throw new Error('AI không trả nội dung. Có thể model từ chối hoặc hết quota.');
    let result; try { result=JSON.parse(content.replace(/^```(?:json)?\s*/i,'').replace(/\s*```$/,'')); } catch { throw new Error('AI trả về JSON không hợp lệ: '+String(content).slice(0,180)); }
    const label=String(result.label||'').trim().toUpperCase();
    const confidence=Number(result.confidence||0);
    if (!options.some(o=>o.label.toUpperCase()===label)) throw new Error('AI trả về nhãn không nằm trong các đáp án.');
    if (!Number.isFinite(confidence) || confidence<0 || confidence>1) throw new Error('AI trả về confidence không hợp lệ.');
    sendResponse({ok:true,label,confidence,reason:String(result.reason||'').slice(0,240),provider});
  })().catch(error=>sendResponse({ok:false,error:error.message||String(error)}));
  return true;
});
