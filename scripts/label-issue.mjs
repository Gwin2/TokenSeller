const areas = new Set(['market', 'portfolio', 'strategy', 'paper', 'ui', 'backend', 'ci', 'docs', 'release']);
const priorities = new Set(['P0', 'P1', 'P2', 'P3']);
const complexities = new Set(['S', 'M', 'L', 'XL']);

function answer(body, heading, allowed) {
  const match = body.match(new RegExp('^### ' + heading + '\\r?\\n(?:\\r?\\n)*([^\\r\\n]+)', 'm'));
  const value = match?.[1].trim();
  return value && allowed.has(value) ? value : null;
}

export function labelsFromIssueBody(body) {
  const area = answer(body, 'Область', areas);
  const priority = answer(body, 'Приоритет', priorities);
  const complexity = answer(body, 'Сложность', complexities);
  return area && priority && complexity
    ? ['area:' + area, 'priority:' + priority, 'complexity:' + complexity]
    : [];
}

async function updateIssueLabels() {
  const selected = labelsFromIssueBody(process.env.ISSUE_BODY ?? '');
  if (!selected.length) {
    console.log('Issue form classification is incomplete; labels were not changed.');
    return;
  }
  const repository = process.env.GITHUB_REPOSITORY;
  const issueNumber = process.env.ISSUE_NUMBER;
  const token = process.env.GH_TOKEN;
  if (!repository || !/^[1-9]\d*$/.test(issueNumber ?? '') || !token) throw new Error('Missing GitHub issue context');
  const root = 'https://api.github.com/repos/' + repository + '/issues/' + issueNumber + '/labels';
  const headers = { Accept: 'application/vnd.github+json', Authorization: 'Bearer ' + token };
  async function request(url, method = 'GET', body) {
    const response = await fetch(url, {
      method,
      headers: { ...headers, ...(body ? { 'Content-Type': 'application/json' } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    if (!response.ok) throw new Error('GitHub labels API returned ' + response.status);
    return response.status === 204 ? null : response.json();
  }
  const current = await request(root + '?per_page=100');
  for (const label of current) {
    if ((label.name.startsWith('priority:') || label.name.startsWith('complexity:')) && !selected.includes(label.name)) {
      await request(root + '/' + encodeURIComponent(label.name), 'DELETE');
    }
  }
  await request(root, 'POST', { labels: selected });
  console.log('Applied ' + selected.join(', '));
}

if (process.env.GITHUB_ACTIONS === 'true') await updateIssueLabels();
