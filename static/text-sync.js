'use strict';

// Image IDs remain attached to editable text. Unlinked, manually inserted text
// is retained when a later image update adds, removes, or moves a glyph.
const TextSync = (() => {
  const units = (text, id = null) => text.split('').map((text) => ({text, id}));
  const value = (tokens) => tokens.map((token) => token.text).join('');
  const center = ({bbox_xyxy: [x1, y1, x2, y2]}) => [(x1 + x2) / 2, (y1 + y2) / 2];

  function layout(result, added = [], deleted = []) {
    const ordered = result.reading_order;
    const characters = ordered.characters;
    const byId = new Map(characters.map((item) => [String(item.character_id), item]));
    const lines = ordered.lines?.length ? ordered.lines : [{character_ids: characters.map((item) => item.character_id)}];
    const groups = lines.map((line, index) => {
      const items = (line.character_ids ?? []).map((id) => byId.get(String(id))).filter(Boolean);
      const boxes = items.map((item) => item.bbox_xyxy);
      const width = boxes.length ? Math.max(...boxes.map((b) => b[2])) - Math.min(...boxes.map((b) => b[0])) : 0;
      const height = boxes.length ? Math.max(...boxes.map((b) => b[3])) - Math.min(...boxes.map((b) => b[1])) : 0;
      const vertical = items.length < 2 || height >= width;
      const cross = items.length ? items.reduce((sum, item) => sum + center(item)[vertical ? 0 : 1], 0) / items.length : 0;
      return {index, items, vertical, cross, additions: []};
    });
    for (const item of added) {
      const point = center(item);
      let closest = groups[0];
      let distance = Infinity;
      for (const group of groups) {
        const d = Math.abs(point[group.vertical ? 0 : 1] - group.cross);
        if (d < distance) { closest = group; distance = d; }
      }
      closest.additions.push(item);
    }
    const removed = new Set(deleted.map(String));
    const entries = [];
    groups.forEach((group, index) => {
      // Preserve the OCR's established line/column order. Insert additions into
      // gaps in that order using their position along the nearest line.
      const slots = Array.from({length: group.items.length + 1}, () => []);
      const axis = group.vertical ? 1 : 0;
      const direction = group.items.length > 1 && center(group.items.at(-1))[axis] < center(group.items[0])[axis] ? -1 : 1;
      for (const item of group.additions) {
        const position = center(item)[axis] * direction;
        let slot = group.items.findIndex((other) => center(other)[axis] * direction > position);
        if (slot < 0) slot = group.items.length;
        slots[slot].push(item);
      }
      slots.forEach((slot, i) => {
        slot.sort((a, b) => (center(a)[axis] - center(b)[axis]) * direction);
        for (const item of [...slot, ...(group.items[i] ? [group.items[i]] : [])]) {
          const id = String(item.character_id);
          if (!removed.has(id)) entries.push({id, text: item.classification.character, added: !!item.manual});
        }
      });
      if (index < groups.length - 1) entries.push({id: `line-break:${index}`, text: '\n'});
    });
    return entries;
  }

  function edit(tokens, next, before = null) {
    const previous = value(tokens);
    if (previous === next) return tokens;
    let prefix = 0;
    let prefixLimit = previous.length;
    let suffixLimit = previous.length;
    if (before?.value === previous) {
      let {start, end} = before;
      const removed = previous.length - next.length;
      if (start === end && removed > 0) {
        if (before.type?.endsWith('Backward')) start = Math.max(0, start - removed);
        else if (before.type?.endsWith('Forward')) end = Math.min(previous.length, end + removed);
      }
      prefixLimit = start;
      suffixLimit = previous.length - end;
    }
    while (prefix < prefixLimit && prefix < previous.length && prefix < next.length && previous[prefix] === next[prefix]) prefix++;
    let suffix = 0;
    while (suffix < suffixLimit && suffix < previous.length - prefix && suffix < next.length - prefix && previous.at(-1 - suffix) === next.at(-1 - suffix)) suffix++;
    const removed = tokens.slice(prefix, previous.length - suffix);
    const owners = [];
    removed.forEach((token, i) => {
      if (i === 0 || token.id !== removed[i - 1].id) owners.push(token.id);
    });
    const replacement = Array.from(next.slice(prefix, next.length - suffix)).flatMap((text, i) => units(text, owners[i] ?? null));
    return [...tokens.slice(0, prefix), ...replacement, ...tokens.slice(previous.length - suffix)];
  }

  function create(entries, text) {
    const tokens = entries.flatMap((entry) => units(entry.text, entry.id));
    return {entries, tokens: edit(tokens, text), removed: {}};
  }

  function signature(entries) {
    return JSON.stringify(entries.map(({id, text}) => [id, text]));
  }

  function update(model, next) {
    if (signature(model.entries) === signature(next)) return model;
    const previousIds = new Set(model.entries.map((entry) => entry.id));
    const nextIds = new Set(next.map((entry) => entry.id));
    const detached = new Set(model.entries.filter((entry) => entry.added || !nextIds.has(entry.id)).map((entry) => entry.id));
    const saved = {...model.removed};
    for (const id of detached) saved[id] = model.tokens.filter((token) => token.id === id);
    let tokens = model.tokens.filter((token) => !detached.has(token.id));
    for (let i = next.length - 1; i >= 0; i--) {
      const entry = next[i];
      if (previousIds.has(entry.id) && !detached.has(entry.id)) continue;
      const block = saved[entry.id] ?? units(entry.text, entry.id);
      let position = -1;
      for (let j = i + 1; j < next.length && position < 0; j++) position = tokens.findIndex((token) => token.id === next[j].id);
      if (position < 0) {
        for (let j = i - 1; j >= 0 && position < 0; j--) {
          const end = tokens.findLastIndex((token) => token.id === next[j].id);
          if (end >= 0) position = end + 1;
        }
      }
      if (position < 0) position = tokens.length;
      tokens.splice(position, 0, ...block);
    }
    return {entries: next, tokens, removed: saved};
  }

  return {layout, edit, create, signature, update, value};
})();
