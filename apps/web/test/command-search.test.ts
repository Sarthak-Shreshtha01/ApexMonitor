import { describe, expect, it } from 'vitest';
import { rankCommands } from '@/shared/ui/command-search';

const cmds = [
  { id: 'a', label: 'Overview', group: 'Page' },
  { id: 'b', label: 'Errors', group: 'Page', keywords: '4xx 5xx failures' },
  { id: 'c', label: 'POST /api/checkout', group: 'Endpoint' },
  { id: 'd', label: 'GET /api/orders/:id', group: 'Endpoint' },
  { id: 'e', label: 'Payments Gateway', group: 'Project' },
];

describe('rankCommands', () => {
  it('keeps the given order for an empty query', () => {
    expect(rankCommands('', cmds).map((c) => c.id)).toEqual(['a', 'b', 'c', 'd', 'e']);
  });
  it('prefix beats word start beats substring; every word must match', () => {
    expect(rankCommands('ord', cmds).map((c) => c.id)).toEqual(['d']);
    expect(rankCommands('pay', cmds)[0].id).toBe('e');
    expect(rankCommands('post check', cmds).map((c) => c.id)).toEqual(['c']);
    expect(rankCommands('api', cmds).map((c) => c.id)).toEqual(['c', 'd']);
  });
  it('searches groups and keywords, and survives regex characters', () => {
    expect(rankCommands('5xx', cmds).map((c) => c.id)).toEqual(['b']);
    expect(rankCommands('endpoint', cmds).map((c) => c.id)).toEqual(['c', 'd']);
    expect(rankCommands(':id (', cmds)).toEqual([]);
    expect(rankCommands('/:id', cmds).map((c) => c.id)).toEqual(['d']);
  });
});
