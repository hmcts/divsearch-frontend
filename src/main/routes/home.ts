import { Application } from 'express';

import { en as common } from '../content/common/content';
import { en as content } from '../content/home/content';

export default function (app: Application): void {
  app.get('/', (req, res) => {
    res.render('home', { common, content });
  });
}
