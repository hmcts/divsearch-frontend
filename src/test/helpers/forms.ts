import request from 'supertest';

type Agent = ReturnType<typeof request.agent>;
export const idamLogin = 'http://localhost:5062/o/authorize';
export const idamLogout = 'http://localhost:5062/o/endSession';

export function field(html: string, name: string): string | undefined {
  return html.match(new RegExp('name="' + name + '" value="([^"]+)"'))?.[1];
}

export async function submit(
  agent: Agent,
  step: string,
  fields: Record<string, string> = {},
  status = 303
): Promise<request.Response> {
  const form = await agent.get(step).expect(200);
  const token = field(form.text, '_csrf');
  if (!token) {
    throw new Error('Missing CSRF token on ' + step);
  }
  return agent
    .post(step)
    .type('form')
    .send({
      searchId: field(form.text, 'searchId'),
      caseReference: field(form.text, 'caseReference'),
      ...fields,
      _csrf: token,
    })
    .expect(status);
}

export async function reachAccount(agent: Agent): Promise<void> {
  for (const step of ['/case-number', '/can-pay-online', '/finalised-after-2015']) {
    await submit(agent, step, { answer: 'yes' });
  }
}

export async function signIn(agent: Agent): Promise<void> {
  await reachAccount(agent);
  await agent.get('/login').expect(303).expect('Location', idamLogin);
  await agent.get('/auth/callback?code=code&state=state').expect(303).expect('Location', '/resume-request');
}

export async function reachLookup(agent: Agent): Promise<void> {
  await signIn(agent);
  await agent.get('/resume-request').expect(303).expect('Location', '/case-reference');
}

export async function signOut(agent: Agent, page: string): Promise<void> {
  const response = await agent.get(page).expect(200);
  await agent
    .post('/logout')
    .type('form')
    .send({ _csrf: field(response.text, '_csrf') })
    .expect(303)
    .expect('Location', idamLogout);
}
