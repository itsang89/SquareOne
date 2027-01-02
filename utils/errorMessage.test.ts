import { createClient } from '@supabase/supabase-js';
import { describe, expect, it } from 'vitest';
import { errorMessage } from './formatters';

const client = (fetch: typeof globalThis.fetch) =>
  createClient('http://127.0.0.1', 'fake', { global: { fetch }, auth: { persistSession: false } });

describe('errorMessage', () => {
  it('shows the reason when the server rejects a profile write', async () => {
    const { error } = await client(async () =>
      new Response(JSON.stringify({ message: 'statement timeout', code: '57014' }), { status: 500 }),
    ).from('profiles').update({ name: 'A' }).eq('id', '1');
    expect(errorMessage(error)).toBe('statement timeout');
  });

  it('shows the reason when the request never reaches the server', async () => {
    const { error } = await client(async () => { throw new TypeError('Failed to fetch'); }).rpc('clear_my_data');
    expect(errorMessage(error)).toContain('Failed to fetch');
  });

  it('keeps Error messages, plain strings and empty values readable', () => {
    expect(errorMessage(new Error('Nope'))).toBe('Nope');
    expect(errorMessage('Nope')).toBe('Nope');
    expect(errorMessage({})).toBe('Something went wrong.');
    expect(errorMessage(null)).toBe('Something went wrong.');
  });
});
