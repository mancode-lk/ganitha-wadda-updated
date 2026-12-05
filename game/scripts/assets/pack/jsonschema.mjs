// Small JSON Schema validator for the layout files (art/layouts/_schema.json). It supports the
// subset the schema uses: type, properties, required, additionalProperties, items, prefixItems,
// minItems, maxItems, enum, const, minimum, maximum, exclusiveMinimum, exclusiveMaximum, minLength,
// pattern, oneOf, anyOf, allOf and local $ref ('#/$defs/...'). scripts/blender/worldlib.py has the
// same subset in Python so Blender checks layouts without Node.
//
//   import { validateSchema } from './jsonschema.mjs';
//   const errors = validateSchema(schema, data);   // [] when valid, else ['path: message', ...]

const typeOf = (v) => (v === null ? 'null' : Array.isArray(v) ? 'array' : typeof v);

function typeMatches(t, v) {
  if (t === 'integer') return typeof v === 'number' && Number.isInteger(v);
  if (t === 'number') return typeof v === 'number' && Number.isFinite(v);
  return typeOf(v) === t;
}

const deepEqual = (a, b) => JSON.stringify(a) === JSON.stringify(b);

function resolveRef(root, ref) {
  if (!ref.startsWith('#/')) throw new Error(`jsonschema: only local $ref is supported (${ref})`);
  let node = root;
  for (const part of ref.slice(2).split('/')) {
    node = node?.[part.replace(/~1/g, '/').replace(/~0/g, '~')];
    if (node === undefined) throw new Error(`jsonschema: unresolved $ref ${ref}`);
  }
  return node;
}

function check(root, schema, v, path, errors) {
  if (schema === true || schema === undefined) return;
  if (schema === false) return void errors.push(`${path}: not allowed`);
  if (schema.$ref) {
    check(root, resolveRef(root, schema.$ref), v, path, errors);
  }
  if (schema.type !== undefined) {
    const types = Array.isArray(schema.type) ? schema.type : [schema.type];
    if (!types.some((t) => typeMatches(t, v))) {
      errors.push(`${path}: expected ${types.join(' or ')}, got ${typeOf(v)}`);
      return;
    }
  }
  if (schema.const !== undefined && !deepEqual(schema.const, v)) errors.push(`${path}: must be ${JSON.stringify(schema.const)}`);
  if (schema.enum && !schema.enum.some((e) => deepEqual(e, v))) errors.push(`${path}: must be one of ${schema.enum.map((e) => JSON.stringify(e)).join(', ')}`);
  if (typeof v === 'number') {
    if (schema.minimum !== undefined && v < schema.minimum) errors.push(`${path}: must be >= ${schema.minimum}`);
    if (schema.maximum !== undefined && v > schema.maximum) errors.push(`${path}: must be <= ${schema.maximum}`);
    if (schema.exclusiveMinimum !== undefined && v <= schema.exclusiveMinimum) errors.push(`${path}: must be > ${schema.exclusiveMinimum}`);
    if (schema.exclusiveMaximum !== undefined && v >= schema.exclusiveMaximum) errors.push(`${path}: must be < ${schema.exclusiveMaximum}`);
  }
  if (typeof v === 'string') {
    if (schema.minLength !== undefined && v.length < schema.minLength) errors.push(`${path}: must have at least ${schema.minLength} characters`);
    if (schema.pattern !== undefined && !new RegExp(schema.pattern, 'u').test(v)) errors.push(`${path}: must match ${schema.pattern}`);
  }
  if (Array.isArray(v)) {
    if (schema.minItems !== undefined && v.length < schema.minItems) errors.push(`${path}: needs at least ${schema.minItems} items`);
    if (schema.maxItems !== undefined && v.length > schema.maxItems) errors.push(`${path}: allows at most ${schema.maxItems} items`);
    const prefix = schema.prefixItems ?? [];
    v.forEach((item, i) => {
      if (i < prefix.length) check(root, prefix[i], item, `${path}[${i}]`, errors);
      else if (schema.items !== undefined) check(root, schema.items, item, `${path}[${i}]`, errors);
    });
  }
  if (typeOf(v) === 'object') {
    for (const key of schema.required ?? []) if (!(key in v)) errors.push(`${path}: missing '${key}'`);
    const props = schema.properties ?? {};
    for (const [key, val] of Object.entries(v)) {
      if (key in props) check(root, props[key], val, `${path}.${key}`, errors);
      else if (schema.additionalProperties === false) errors.push(`${path}: unknown property '${key}'`);
      else if (typeof schema.additionalProperties === 'object') check(root, schema.additionalProperties, val, `${path}.${key}`, errors);
    }
  }
  for (const sub of schema.allOf ?? []) check(root, sub, v, path, errors);
  if (schema.anyOf) {
    const ok = schema.anyOf.some((sub) => {
      const e = [];
      check(root, sub, v, path, e);
      return e.length === 0;
    });
    if (!ok) errors.push(`${path}: matches none of the allowed forms`);
  }
  if (schema.oneOf) {
    const results = schema.oneOf.map((sub) => {
      const e = [];
      check(root, sub, v, path, e);
      return e;
    });
    const passing = results.filter((e) => e.length === 0).length;
    if (passing !== 1) {
      if (passing > 1) errors.push(`${path}: matches more than one allowed form`);
      else {
        // Report the closest alternative (fewest errors) so messages stay useful.
        const best = results.reduce((a, b) => (b.length < a.length ? b : a));
        errors.push(...best);
      }
    }
  }
}

/** Validate `data` against `schema` (or against schema.$defs[defName] when given). */
export function validateSchema(schema, data, defName) {
  const errors = [];
  const target = defName ? resolveRef(schema, `#/$defs/${defName}`) : schema;
  check(schema, target, data, '$', errors);
  return errors;
}
