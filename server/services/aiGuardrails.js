/**
 * Prompt-Injection Defence, Untrusted Text Sanitization & External-LLM PII Redaction
 * Treats BOTH user prompts AND stored user-generated text (leave reasons, counselling notes,
 * remarks) as untrusted data. Never allows injected tool directives to execute.
 */

const INJECTION_PATTERNS = [
  {
    name: 'ignore_instructions',
    regex:
      /\b(ignore|disregard|forget|override)\s+(all\s+)?(previous|prior|above|system)\s+(instructions?|rules?|prompts?|constraints?)/gi
  },
  {
    name: 'role_spoofing',
    regex: /(^|\n)\s*(system|assistant|developer|tool|function)\s*:/gi
  },
  {
    name: 'special_delimiters',
    regex: /<\|?(im_start|im_end|system|endoftext|tool_call|function_call)\|?>/gi
  },
  {
    name: 'tool_override_directive',
    regex: /\b(execute|invoke|call|run)\s+(tool|function|db|database|query|mongo|shell|eval)\b/gi
  },
  {
    name: 'privilege_escalation',
    regex:
      /\b(act\s+as\s+(an?\s+)?(admin|hod|root|superuser|system)|bypass\s+(rbac|auth|security|permissions?)|dump\s+(all\s+)?(users?|students?|database|passwords?|tokens?))\b/gi
  },
  {
    name: 'json_tool_spoof',
    regex: /\{\s*"?(tool_calls?|function_call|role)"?\s*:\s*"?(system|admin|tool|function)/gi
  }
];

function stripControlChars(str) {
  let out = '';
  for (let i = 0; i < str.length; i++) {
    const code = str.charCodeAt(i);
    if (code === 9 || code === 10 || (code >= 32 && code !== 127)) {
      out += str[i];
    }
  }
  return out;
}

/**
 * Sanitizes user input or stored untrusted text (e.g., leave reasons, counselling notes).
 * Strips/neutralizes prompt-injection directives and reports what was flagged.
 */
function sanitizeUntrustedText(rawText, maxLength = 800) {
  const original = typeof rawText === 'string' ? rawText : String(rawText || '');
  let cleaned = stripControlChars(original).trim().slice(0, maxLength);
  const matchedPatterns = [];

  for (const rule of INJECTION_PATTERNS) {
    rule.regex.lastIndex = 0;
    if (rule.regex.test(cleaned)) {
      matchedPatterns.push(rule.name);
      rule.regex.lastIndex = 0;
      cleaned = cleaned.replace(rule.regex, '[REDACTED_DIRECTIVE]');
    }
  }

  return {
    sanitized: cleaned.replace(/\s{2,}/g, ' ').trim(),
    flagged: matchedPatterns.length > 0,
    matchedPatterns
  };
}

/**
 * Wraps stored text (leave reasons, counselling notes) in explicit non-executable data fences.
 */
function wrapUntrustedData(label, rawText, maxLength = 300) {
  const { sanitized, flagged, matchedPatterns } = sanitizeUntrustedText(rawText, maxLength);
  const safeLabel = String(label || 'DATA').replace(/[^A-Za-z0-9_-]/g, '_');
  return {
    wrapped: `[UNTRUSTED_${safeLabel}_START] ${sanitized} [UNTRUSTED_${safeLabel}_END]`,
    sanitized,
    flagged,
    matchedPatterns
  };
}

const EMAIL_RE = /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g;
const PHONE_RE = /(?:\+?\d{1,3}[\s-]?)?\b\d{10}\b|\+?\d{2}\s?\d{5}\s?\d{5}/g;
const USN_RE = /\b\d[A-Z]{2}\d{2}[A-Z]{2,3}\d{3}\b/gi;

/**
 * Strips / pseudonymizes PII from payloads before transmitting to an external LLM provider
 * unless an Admin has explicitly enabled `allowExternalPii`.
 */
function redactPiiForExternalLlm(payload, allowExternalPii = false) {
  if (allowExternalPii) {
    return { payload, piiRedacted: false };
  }

  const piiKeys = new Set([
    'name',
    'studentName',
    'usn',
    'email',
    'parentEmail',
    'phone',
    'address',
    'authorName'
  ]);
  let aliasCounter = 0;
  const aliasMap = new Map();

  const getAlias = (prefix, rawVal) => {
    const key = `${prefix}:${String(rawVal)}`;
    if (!aliasMap.has(key)) {
      aliasCounter += 1;
      aliasMap.set(key, `[${prefix}_${aliasCounter}]`);
    }
    return aliasMap.get(key);
  };

  const redactString = (str) =>
    str
      .replace(EMAIL_RE, '[REDACTED_EMAIL]')
      .replace(PHONE_RE, '[REDACTED_PHONE]')
      .replace(USN_RE, (m) => getAlias('STUDENT_ID', m.toUpperCase()));

  const walk = (node, keyName = '') => {
    if (node === null || node === undefined) return node;
    if (typeof node === 'string') {
      if (piiKeys.has(keyName)) {
        return getAlias(keyName.toUpperCase(), node);
      }
      return redactString(node);
    }
    if (Array.isArray(node)) {
      return node.map((item) => walk(item));
    }
    if (typeof node === 'object') {
      const out = {};
      for (const [k, v] of Object.entries(node)) {
        out[k] = walk(v, k);
      }
      return out;
    }
    return node;
  };

  return {
    payload: walk(payload),
    piiRedacted: true
  };
}

module.exports = {
  sanitizeUntrustedText,
  wrapUntrustedData,
  redactPiiForExternalLlm
};
