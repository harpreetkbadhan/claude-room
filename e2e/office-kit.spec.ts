import { expect, test, type Page } from '@playwright/test';

type Hook = { layers(): string[]; visitors(): string[] };
const hook = <T>(page: Page, f: (h: Hook) => T) =>
  page.evaluate((src) => {
    const h = (window as unknown as { __claudeRoom: Hook }).__claudeRoom;
    return (new Function('h', `return (${src})(h)`) as (h: Hook) => unknown)(h);
  }, f.toString()) as Promise<T>;
const layers = (page: Page) => hook(page, (h) => h.layers());

async function openOffice(page: Page, query: string) {
  await page.goto(`/?demo&test${query}`);
  await page.waitForFunction(
    () => 'layers' in ((window as { __claudeRoom?: object }).__claudeRoom ?? {}),
  );
}

test('compositing kit layers reuses the office background when loading and changing lighting', async ({
  page,
}) => {
  await page.addInitScript(() => window.localStorage.setItem('claude-room.theme', 'morning'));
  const backgrounds: string[] = [];
  await page.route(/\/assets\/office-\w+\.png$/, (route) => {
    backgrounds.push(new URL(route.request().url()).pathname);
    return route.continue();
  });
  const holidayLayer = (theme: string) =>
    page.waitForResponse(new RegExp(`/assets/kit/holidays/${theme}/.*valentines.*\\.png$`));

  await Promise.all([holidayLayer('morning'), openOffice(page, '&holiday=valentines')]);
  expect(backgrounds).toEqual(['/assets/office-morning.png']);

  await page.locator('#settings-toggle').click();
  await Promise.all([holidayLayer('evening'), page.locator('[data-theme="evening"]').click()]);
  expect(backgrounds).toEqual(['/assets/office-morning.png', '/assets/office-evening.png']);
});

// The ?demo office runs in the page, so this spec never touches the shared e2e server.
test('office settings change the wall and the season, and are remembered', async ({ page }) => {
  await openOffice(page, '&holiday=valentines');
  await expect
    .poll(() => layers(page))
    .toContainEqual(expect.stringMatching(/holidays\/.*valentines/));
  await expect.poll(() => layers(page)).toContainEqual(expect.stringMatching(/wall\/.*poster-1/));
  await expect
    .poll(() => layers(page))
    .toContainEqual(expect.stringMatching(/wall\/.*employee-of-the-month/));

  await page.locator('#settings-toggle').click();
  await page.selectOption('#office-season', 'summer');
  await page.selectOption('#office-posters', 'off');
  await page.selectOption('#office-employee', 'off');
  await expect
    .poll(() => layers(page))
    .toContainEqual(expect.stringMatching(/seasonal\/.*desk-fan/));
  await expect.poll(async () => (await layers(page)).some((l) => l.includes('/wall/'))).toBe(false);

  await page.reload();
  await page.waitForFunction(
    () => 'layers' in ((window as { __claudeRoom?: object }).__claudeRoom ?? {}),
  );
  await expect
    .poll(() => layers(page))
    .toContainEqual(expect.stringMatching(/seasonal\/.*desk-fan/));
  expect((await layers(page)).some((l) => l.includes('/wall/'))).toBe(false);
  await expect(page.locator('#office-season')).toHaveValue('summer');
});

test('?visitors brings every visitor in, plumber and client included', async ({ page }) => {
  await openOffice(page, '&visitors');
  await expect
    .poll(() => hook(page, (h) => h.visitors()), { timeout: 15_000 })
    .toEqual(['cat', 'cleaner', 'client', 'mail', 'pigeon', 'plumber']);
});
