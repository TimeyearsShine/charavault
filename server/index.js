import path from 'node:path';
import express from 'express';
import { config, ROOT } from './config.js';
import { api } from './routes.js';
import { enabled, redirectUri } from './baidu.js';

const app = express();
app.set('trust proxy', true);
app.disable('x-powered-by');
app.use(express.json({ limit: '2mb' }));

app.use('/api', api);
app.use(
  express.static(path.join(ROOT, 'web'), {
    setHeaders: (res, p) => {
      if (p.endsWith('.html')) res.setHeader('Cache-Control', 'no-cache');
    },
  }),
);
app.get('*', (req, res) => res.sendFile(path.join(ROOT, 'web', 'index.html')));

app.listen(config.port, config.host || '0.0.0.0', () => {
  console.log(`CharaVault 已启动： http://localhost:${config.port}`);
  console.log(`数据目录：${config.dataDir}`);
  console.log(enabled() ? `百度网盘：已启用，回调地址 ${redirectUri()}` : '百度网盘：未配置（可在网页「设置 → 百度网盘」中填写 AppKey / SecretKey）');
});
