import './polyfills';
import './index.css';
import { createRoot } from 'react-dom/client';

async function bootstrap() {
  const { default: App } = await import('./App.tsx');
  createRoot(document.getElementById('root')!).render(<App />);
}

bootstrap();
