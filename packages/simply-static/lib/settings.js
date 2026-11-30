'use strict';

function lines(value) {
  return String(value || '').split(/\r?\n/).map(item => item.trim()).filter(Boolean);
}

function arraySetting(value, label) {
  if (!value) return [];
  let parsed;
  try {
    parsed = typeof value === 'string' ? JSON.parse(value) : value;
  } catch {
    throw new Error(`${label} must be valid JSON`);
  }
  if (!Array.isArray(parsed)) throw new Error(`${label} must be an array`);
  return parsed;
}

function integrationSettings(values) {
  if (values.commentServerUrl) {
    const endpoint = new URL(values.commentServerUrl);
    if (endpoint.protocol !== 'https:' || endpoint.username || endpoint.password) {
      throw new Error('Comment server must use HTTPS without credentials');
    }
  }
  const forms = arraySetting(values.forms, 'Form mappings');
  for (const form of forms) {
    if (!form || typeof form.selector !== 'string' || !form.selector.trim() || typeof form.endpoint !== 'string') {
      throw new Error('Each form mapping requires a selector and endpoint');
    }
    const endpoint = new URL(form.endpoint);
    if (endpoint.protocol !== 'https:' || endpoint.username || endpoint.password) {
      throw new Error('Form endpoints must be HTTPS without credentials');
    }
  }
  const additionalFiles = arraySetting(values.additionalFiles, 'Additional files');
  for (const file of additionalFiles) {
    if (!file || typeof file.source !== 'string' || !file.source || typeof file.target !== 'string' || !file.target) {
      throw new Error('Each additional file requires source and target paths');
    }
  }
  return {forms, additionalFiles, searchSelectors: Array.isArray(values.searchSelectors) ?
    values.searchSelectors : lines(values.searchSelectors)};
}

module.exports = {lines, arraySetting, integrationSettings};
