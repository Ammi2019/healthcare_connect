// On the web, load Inter (the mockup's typeface) and use it for all text. Icons keep their own font:
// react-native-web gives every <Text> the class below, and an icon's font is set on its own element.
import { Platform } from 'react-native';

if (Platform.OS === 'web' && typeof document !== 'undefined' && !document.getElementById('hc-inter')) {
    const link = document.createElement('link');
    link.id = 'hc-inter';
    link.rel = 'stylesheet';
    link.href = 'https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&display=swap';
    document.head.appendChild(link);
    const style = document.createElement('style');
    style.textContent = `
        html, body, input, textarea, button { font-family: Inter, system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; }
        body { background: #F4F7F7; }
        @media (prefers-color-scheme: dark) { body { background: #0E1518; } }
    `;
    document.head.appendChild(style);
}
export {};
