import { Request, Response } from 'express';

import { en as commonContent } from '../content/common/content';

export function answerFrom(request: Request, name: string): string {
  const value: unknown = request.body?.[name];
  return typeof value === 'string' ? value.trim() : '';
}

export function render(
  response: Response,
  screen: string,
  content: { title: string },
  page: object = {},
  errors: Record<string, string> = {},
  status = 200
): void {
  const errorList = Object.entries(errors).map(([id, text]) => ({ text, href: '#' + id }));
  response.status(errorList.length ? 400 : status).render('journey/' + screen, {
    ...page,
    common: commonContent,
    content,
    errors,
    errorList,
  });
}
