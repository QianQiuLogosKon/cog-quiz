// 题库录入工具。每个章节文件开头写 setCh(章号)，然后用下面的函数加题。
// id 一经使用不要改，做题记录按 id 保存。
// 判断  qJ(id, 题干, true/false, 解析, {past:true})
// 单选  qS(id, 题干, [选项...], 正确选项下标(从0起), 解析, 选项)
// 不定项 qM(id, 题干, [选项...], [正确下标...], 解析, 选项)
// 填空（按顺序）qF(id, 题干, [[第1空可接受答案...], [第2空...]], 解析, 选项)
// 填空（任填几个）qFU(id, 题干, [[答案组1...], [答案组2...], ...], 要填几个, 解析, 选项)
// 简答  qE(id, 题目, 参考答案, {past:true})
// 选项里的 fixed:true 表示选项不打乱（如「以上都对」类题）。
window.BANK = {q: [], essay: [], ch: 0};
var P = {past: true};   // 往年题标记，写成 qJ(..., P)
function setCh(c) { BANK.ch = c; }
function _add(o, extra) { BANK.q.push(Object.assign({ch: BANK.ch}, o, extra || {})); }
function qJ(id, q, answer, exp, o) { _add({id, type: 'judge', q, answer, exp}, o); }
function qS(id, q, options, answer, exp, o) { _add({id, type: 'single', q, options, answer, exp}, o); }
function qM(id, q, options, answer, exp, o) { _add({id, type: 'multi', q, options, answer, exp}, o); }
function qF(id, q, answer, exp, o) { _add({id, type: 'fill', q, answer, exp}, o); }
function qFU(id, q, answer, need, exp, o) { _add({id, type: 'fill', q, answer, need, exp}, o); }
function qE(id, ch, q, a, o) { BANK.essay.push(Object.assign({id, ch, q, a}, o || {})); }
