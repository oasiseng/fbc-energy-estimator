// Runs the page's own <script> blocks in a Node vm against a small DOM stub.
// No dependencies. Set CALC_HTML to test another copy of the page.
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const file = process.env.CALC_HTML || path.join(__dirname, '..', 'energy-calculator.html');
const html = fs.readFileSync(file, 'utf8');
const attr = (tag, name) => {
  const m = tag.match(new RegExp(`\\s${name}(?:="([^"]*)")?(?=[\\s>/])`));
  return m ? (m[1] === undefined ? '' : m[1]) : null;
};
const text = h => h.replace(/<[^>]*>/g, '').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();

function makeElement(tag = '', body = '') {
  const name = (tag.match(/^<(\w+)/) || [, 'div'])[1].toUpperCase();
  const type = attr(tag, 'type');
  const classes = new Set((attr(tag, 'class') || '').split(/\s+/).filter(Boolean));
  const listeners = {};
  let inner = body, value = attr(tag, 'value') || '';
  const el = {
    tagName: name, id: attr(tag, 'id'), hidden: attr(tag, 'hidden') !== null, style: {}, validationMessage: '',
    addEventListener: (ev, fn) => (listeners[ev] ||= []).push(fn),
    fire: (ev, e = {}) => (listeners[ev] || []).forEach(fn => fn({ target: el, preventDefault() {}, ...e })),
    click: () => el.fire('click'), scrollIntoView() {}, remove() {}, appendChild() {}, closest: () => null,
    classList: { add: c => classes.add(c), remove: c => classes.delete(c), contains: c => classes.has(c) },
    get className() { return [...classes].join(' '); },
    set className(v) { classes.clear(); v.split(/\s+/).filter(Boolean).forEach(c => classes.add(c)); },
    get innerHTML() { return inner; }, set innerHTML(v) { inner = String(v); },
    get textContent() { return text(inner); },
    set textContent(v) { inner = String(v).replace(/&/g, '&amp;').replace(/</g, '&lt;'); },
    checkValidity() {
      const bad = msg => { el.validationMessage = msg; return false; };
      if (attr(tag, 'required') !== null && value === '') return bad('required');
      const min = attr(tag, 'min'), max = attr(tag, 'max');
      if (type === 'number' && min !== null && +value < +min) return bad(`minimum ${min}`);
      if (type === 'number' && max !== null && +value > +max) return bad(`maximum ${max}`);
      return true;
    }
  };
  if (name === 'SELECT') {
    const options = [...body.matchAll(/<option([^>]*)>([\s\S]*?)<\/option>/g)].map(m => (
      { value: attr(`<option${m[1]}>`, 'value'), textContent: text(m[2]), selected: / selected/.test(m[1]) }));
    value = (options.find(o => o.selected) || options[0]).value;
    Object.defineProperty(el, 'selectedOptions', { get: () => options.filter(o => o.value === value) });
    Object.defineProperty(el, 'value', { enumerable: true, get: () => value,
      set: v => { value = options.some(o => o.value === String(v)) ? String(v) : ''; } });
  } else {
    Object.defineProperty(el, 'value', { enumerable: true, get: () => value,
      set: v => { value = type === 'number' && (String(v).trim() === '' || !Number.isFinite(+v)) ? '' : String(v); } });
  }
  return el;
}

function openPage() {
  const els = {};
  const markup = html.replace(/<script[\s\S]*?<\/script>/g, '');
  for (const m of markup.matchAll(/<(\w+)\b[^>]*\sid="([^"]+)"[^>]*>/g)) {
    const rest = markup.slice(m.index + m[0].length);
    const end = rest.indexOf(`</${m[1]}>`);
    els[m[2]] = makeElement(m[0], m[1] === 'input' ? '' : rest.slice(0, end));
  }
  els['energy-form'].querySelectorAll = () => Object.values(els).filter(e => e.tagName === 'INPUT' && e.required);
  for (const m of markup.matchAll(/<input[^>]*\sid="([^"]+)"[^>]*>/g)) els[m[1]].required = attr(m[0], 'required') !== null;
  els['energy-form'].querySelector = sel => {
    const m = markup.match(new RegExp(`<label for="${sel.match(/for="([^"]+)"/)[1]}">([\\s\\S]*?)</label>`));
    return m && { textContent: text(m[1]) };
  };
  const saved = [];
  let ready;
  const ctx = vm.createContext({
    console, Date, module: undefined,
    document: {
      getElementById: id => els[id] || null, createElement: () => makeElement(), body: makeElement(),
      addEventListener: (ev, fn) => { ready = fn; }
    },
    window: { print() {} },
    Blob: class { constructor(parts) { saved.push(parts.join('')); } },
    URL: { createObjectURL: () => 'blob:', revokeObjectURL() {} },
    FileReader: class { readAsText(f) { this.result = f.content; this.onload(); } }
  });
  for (const m of html.matchAll(/<script[^>]*>([\s\S]*?)<\/script>/g)) vm.runInContext(m[1], ctx);
  ready();

  const page = {
    els, html, saved,
    engine: vm.runInContext('OasisEngine', ctx),
    // Fields a given copy of the page does not have are skipped
    set(values) { for (const [k, v] of Object.entries(values)) if (els[k]) els[k].value = String(v); return page; },
    calculate() { els['calculate-btn'].click(); return page; },
    load(data) { els['load-input'].fire('change', { target: { files: [{ content: typeof data === 'string' ? data : JSON.stringify(data) }], value: '' } }); return page; },
    save() { els['save-btn'].click(); return JSON.parse(saved.at(-1)); },
    get shown() { return els['results-section'].classList.contains('show'); },
    get verdict() { return els['stamp-word'].textContent; },
    get ratio() { return els['epl-value'].textContent; },
    get error() { return els['form-error'].textContent; },
    text: id => (els[id] ? els[id].textContent : ''),
    row(table, label) {
      const tr = els[table].innerHTML.split('</tr>').find(r => r.includes(`<td>${label}`));
      return tr && [...tr.matchAll(/<td class="num">([^<]*)<\/td>/g)].map(m => +m[1].replace(/,/g, '').replace('−', '-'));
    }
  };
  return page;
}

module.exports = { openPage };
