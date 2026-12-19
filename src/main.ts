import { createApp } from 'vue';
import './style.css';

async function start() {
  const printerPage = window.top === window && location.hash === '#connect-printer';
  const page = printerPage ? await import('./PrinterPage.vue') : await import('./App.vue');
  createApp(page.default).mount('#app');
}

void start();
