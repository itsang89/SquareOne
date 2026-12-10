import { expect, it } from 'vitest';
import backlog from '../improvement.md?raw';

it('labels the old backlog as historical before showing obsolete proposals', () => {
  const notice = backlog.split('## Priority checklist')[0];
  expect(notice).toContain('Historical backlog');
  expect(notice).toContain('Guest mode was retired');
  expect(notice).toContain('[Current architecture](docs/architecture.md)');
});
