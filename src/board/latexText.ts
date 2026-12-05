/**
 * LaTeX → readable Unicode for canvas text.
 *
 * The whiteboard draws formulas with plain `fillText`, so LaTeX the board
 * director writes anyway (`W_{merged} = \sum \alpha_i P_i`, `\gg 1 TB`) showed
 * up as raw backslashes. This turns the common subset into Unicode
 * (`W_merged = ∑ αᵢ Pᵢ`, `≫ 1 TB`). Plain text passes through unchanged.
 */

const SYMBOLS: Record<string, string> = {
  alpha: 'α', beta: 'β', gamma: 'γ', delta: 'δ', epsilon: 'ε', varepsilon: 'ε', zeta: 'ζ',
  eta: 'η', theta: 'θ', vartheta: 'ϑ', iota: 'ι', kappa: 'κ', lambda: 'λ', mu: 'μ', nu: 'ν',
  xi: 'ξ', pi: 'π', rho: 'ρ', sigma: 'σ', tau: 'τ', upsilon: 'υ', phi: 'φ', varphi: 'φ',
  chi: 'χ', psi: 'ψ', omega: 'ω',
  Gamma: 'Γ', Delta: 'Δ', Theta: 'Θ', Lambda: 'Λ', Xi: 'Ξ', Pi: 'Π', Sigma: 'Σ', Phi: 'Φ',
  Psi: 'Ψ', Omega: 'Ω',
  sum: '∑', prod: '∏', int: '∫', oint: '∮', partial: '∂', nabla: '∇', infty: '∞',
  cdot: '·', times: '×', div: '÷', pm: '±', mp: '∓', ast: '∗', star: '⋆', circ: '∘',
  leq: '≤', le: '≤', geq: '≥', ge: '≥', neq: '≠', ne: '≠', approx: '≈', equiv: '≡',
  sim: '∼', simeq: '≃', cong: '≅', propto: '∝', gg: '≫', ll: '≪',
  to: '→', rightarrow: '→', leftarrow: '←', Rightarrow: '⇒', Leftarrow: '⇐',
  leftrightarrow: '↔', Leftrightarrow: '⇔', implies: '⇒', iff: '⇔', mapsto: '↦',
  uparrow: '↑', downarrow: '↓',
  in: '∈', notin: '∉', ni: '∋', subset: '⊂', subseteq: '⊆', supset: '⊃', supseteq: '⊇',
  cup: '∪', cap: '∩', setminus: '∖', emptyset: '∅', varnothing: '∅',
  forall: '∀', exists: '∃', neg: '¬', land: '∧', wedge: '∧', lor: '∨', vee: '∨',
  oplus: '⊕', otimes: '⊗', perp: '⊥', parallel: '∥', angle: '∠', triangle: '△',
  ldots: '…', dots: '…', cdots: '⋯', vdots: '⋮', degree: '°', prime: '′',
  langle: '⟨', rangle: '⟩', lfloor: '⌊', rfloor: '⌋', lceil: '⌈', rceil: '⌉',
  quad: ' ', qquad: '  ', log: 'log', ln: 'ln', exp: 'exp', sin: 'sin', cos: 'cos',
  tan: 'tan', max: 'max', min: 'min', lim: 'lim', arg: 'arg', det: 'det',
  argmax: 'argmax', argmin: 'argmin', mathbb: '', R: 'ℝ',
};

const SUB: Record<string, string> = {
  '0': '₀', '1': '₁', '2': '₂', '3': '₃', '4': '₄', '5': '₅', '6': '₆', '7': '₇', '8': '₈',
  '9': '₉', '+': '₊', '-': '₋', '=': '₌', '(': '₍', ')': '₎', a: 'ₐ', e: 'ₑ', h: 'ₕ', i: 'ᵢ',
  j: 'ⱼ', k: 'ₖ', l: 'ₗ', m: 'ₘ', n: 'ₙ', o: 'ₒ', p: 'ₚ', r: 'ᵣ', s: 'ₛ', t: 'ₜ', u: 'ᵤ',
  v: 'ᵥ', x: 'ₓ', 'β': 'ᵦ', 'γ': 'ᵧ', 'ρ': 'ᵨ', 'φ': 'ᵩ', 'χ': 'ᵪ',
};

const SUP: Record<string, string> = {
  '0': '⁰', '1': '¹', '2': '²', '3': '³', '4': '⁴', '5': '⁵', '6': '⁶', '7': '⁷', '8': '⁸',
  '9': '⁹', '+': '⁺', '-': '⁻', '=': '⁼', '(': '⁽', ')': '⁾', a: 'ᵃ', b: 'ᵇ', c: 'ᶜ', d: 'ᵈ',
  e: 'ᵉ', f: 'ᶠ', g: 'ᵍ', h: 'ʰ', i: 'ⁱ', j: 'ʲ', k: 'ᵏ', l: 'ˡ', m: 'ᵐ', n: 'ⁿ', o: 'ᵒ',
  p: 'ᵖ', r: 'ʳ', s: 'ˢ', t: 'ᵗ', u: 'ᵘ', v: 'ᵛ', w: 'ʷ', x: 'ˣ', y: 'ʸ', z: 'ᶻ', T: 'ᵀ',
  '∘': '°', '′': '′', '*': '*',
};

/** Maps every char through `table`, or returns null when one has no form. */
function mapAll(s: string, table: Record<string, string>): string | null {
  let out = '';
  for (const ch of s) {
    if (ch === ' ') continue;
    const m = table[ch];
    if (m === undefined) return null;
    out += m;
  }
  return out;
}

/** Content of `{...}` starting at `open` (index of '{'), handling nesting. */
function braced(s: string, open: number): { body: string; end: number } | null {
  if (s[open] !== '{') return null;
  let depth = 0;
  for (let i = open; i < s.length; i++) {
    if (s[i] === '{') depth++;
    else if (s[i] === '}') {
      depth--;
      if (depth === 0) return { body: s.slice(open + 1, i), end: i + 1 };
    }
  }
  return null;
}

/** Replaces `\name{arg}` (one or two args) using `fn`, innermost-safe. */
function replaceCommand(
  s: string,
  name: string,
  argc: 1 | 2,
  fn: (a: string, b: string) => string,
): string {
  const re = new RegExp(`\\\\${name}(?![a-zA-Z])\\s*`, 'g');
  let guard = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(s)) && guard++ < 40) {
    const a = braced(s, m.index + m[0].length);
    if (!a) continue;
    let b: { body: string; end: number } | null = null;
    if (argc === 2) {
      b = braced(s, a.end);
      if (!b) continue;
    }
    const rep = fn(a.body, b?.body ?? '');
    s = s.slice(0, m.index) + rep + s.slice(b ? b.end : a.end);
    re.lastIndex = m.index;
  }
  return s;
}

const simple = (x: string) => /^[\p{L}\p{N}.]+$/u.test(x.trim());

export function latexToUnicode(input: string): string {
  if (!input || !/[\\^_{}$]/.test(input)) return input;
  let s = input.replace(/\$+/g, '');

  for (const wrap of ['text', 'mathrm', 'mathbf', 'mathit', 'mathsf', 'textbf', 'operatorname', 'boldsymbol', 'mathcal']) {
    s = replaceCommand(s, wrap, 1, (a) => a);
  }
  s = replaceCommand(s, 'mathbb', 1, (a) => ({ R: 'ℝ', N: 'ℕ', Z: 'ℤ', Q: 'ℚ', C: 'ℂ' })[a.trim()] ?? a);
  s = s.replace(/\\[dt]frac/g, '\\frac');
  s = replaceCommand(s, 'frac', 2, (a, b) => `${simple(a) ? a : `(${a})`}/${simple(b) ? b : `(${b})`}`);
  s = replaceCommand(s, 'sqrt', 1, (a) => (simple(a) ? `√${a}` : `√(${a})`));
  s = replaceCommand(s, 'vec', 1, (a) => `${a}⃗`);
  s = replaceCommand(s, 'overrightarrow', 1, (a) => `${a}⃗`);
  s = replaceCommand(s, 'hat', 1, (a) => `${a}̂`);
  s = replaceCommand(s, 'bar', 1, (a) => `${a}̄`);
  s = replaceCommand(s, 'overline', 1, (a) => `${a}̄`);
  s = replaceCommand(s, 'tilde', 1, (a) => `${a}̃`);
  s = replaceCommand(s, 'dot', 1, (a) => `${a}̇`);

  s = s.replace(/\\(left|right|big|Big|bigg|Bigg)(?![a-zA-Z])/g, '');
  s = s.replace(/\\[,;:! ]/g, ' ');
  s = s.replace(/\\\\/g, ' ');
  s = s.replace(/\\([a-zA-Z]+)/g, (whole, name: string) => SYMBOLS[name] ?? name);
  s = s.replace(/\\([{}%&#_$])/g, '$1');

  // Superscripts / subscripts: ^{...}, ^x, _{...}, _x
  const script = (re: RegExp, table: Record<string, string>, mark: string) => {
    s = s.replace(re, (_w, grp: string | undefined, single: string | undefined) => {
      const body = (grp ?? single ?? '').trim();
      if (mark === '^' && (body === '∘' || body === 'circ')) return '°';
      const mapped = mapAll(body, table);
      if (mapped !== null && mapped.length > 0) return mapped;
      return body.length <= 1 ? `${mark}${body}` : `${mark}(${body})`;
    });
  };
  script(/\^(?:\{([^{}]*)\}|([^\s{}]))/g, SUP, '^');
  // A bare `_x` only when no letter follows: `w_next` is an identifier, not w subscript n.
  script(/_(?:\{([^{}]*)\}|([^\s{}])(?!\p{L}))/gu, SUB, '_');
  // Non-mappable subscript words read better without brackets: W_(merged) → W_merged
  s = s.replace(/_\(([\p{L}\p{N}]+)\)/gu, '_$1');

  s = s.replace(/[{}]/g, '');
  return s.replace(/\s{2,}/g, ' ').trim();
}
