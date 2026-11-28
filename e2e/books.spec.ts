import { expect, test } from '@playwright/test';
import { startExample, type Running } from './helpers.js';

let app: Running | undefined;
test.afterEach(async () => {
  await app?.stop();
  app = undefined;
});

test('npm run dev:demo shows the sample books without any .env file', async ({ page }) => {
  app = await startExample(['npm', 'run', 'dev:demo'], 5173);
  await page.goto(app.url);
  await expect(page.getByText('클린 코드')).toBeVisible();
  await expect(page.getByText('토비의 스프링')).toBeVisible();
  await page.screenshot({ path: 'e2e/screenshots/books.png' });
});

test('--scenario empty shows the empty state', async ({ page }) => {
  app = await startExample(['npm', 'run', 'dev:demo:empty'], 5181);
  await page.goto(app.url);
  await expect(page.getByTestId('empty')).toBeVisible();
  await page.screenshot({ path: 'e2e/screenshots/empty.png' });
});

test('a 500 response shows the error state', async ({ page }) => {
  app = await startExample(['npm', 'run', 'dev:demo'], 5182);
  await page.goto(`${app.url}?view=error`);
  await expect(page.getByTestId('error')).toBeVisible();
  await page.screenshot({ path: 'e2e/screenshots/error.png' });
});

test('the /__demo page lists routes and recent requests', async ({ page }) => {
  app = await startExample(['npm', 'run', 'dev:demo'], 5183);
  await page.goto(app.url);
  await expect(page.getByText('클린 코드')).toBeVisible();
  await page.goto('http://127.0.0.1:4010/__demo');
  await expect(page.getByText('/books/:id').or(page.getByText('/books').first())).toBeVisible();
  await page.screenshot({ path: 'e2e/screenshots/inspect.png' });
});
