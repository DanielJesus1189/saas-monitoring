import { createServer } from 'node:http';

export function createFixture() {
  return createServer((request, response) => {
    if (request.method !== 'GET') {
      response.writeHead(405).end();
      return;
    }

    switch (request.url) {
      case '/':
        response.writeHead(200).end('OK');
        break;
      case '/error':
        response.writeHead(500).end('Error');
        break;
      case '/timeout':
        break;
      case '/redirect':
        response.writeHead(302, { Location: '/' }).end();
        break;
      default:
        response.writeHead(404).end();
    }
  });
}

if (import.meta.main) {
  createFixture().listen(3001, '127.0.0.1', () => {
    console.log('HTTP fixture listening on http://127.0.0.1:3001/');
  });
}
