// Where the portal finds the server.
// Live: the Render server's custom domain. Local testing on this computer: localhost.
export const API_URL = (location.hostname === 'localhost' || location.hostname === '127.0.0.1')
  ? 'http://localhost:3999'
  : 'https://api.liveservice247.com';
