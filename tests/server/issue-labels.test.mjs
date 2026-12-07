import { describe, expect, it } from 'vitest';
import { labelsFromIssueBody } from '../../scripts/label-issue.mjs';

describe('issue form labels', () => {
  it('maps validated form choices to repository labels', () => {
    const body = '### Область\n\nmarket\n\n### Приоритет\n\nP1\n\n### Сложность\n\nM';
    expect(labelsFromIssueBody(body)).toEqual(['area:market', 'priority:P1', 'complexity:M']);
  });

  it('does not apply unknown or incomplete classifications', () => {
    expect(labelsFromIssueBody('### Область\n\n../../admin\n\n### Приоритет\n\nP0\n\n### Сложность\n\nXL')).toEqual([]);
    expect(labelsFromIssueBody('### Область\n\nui')).toEqual([]);
  });
});
