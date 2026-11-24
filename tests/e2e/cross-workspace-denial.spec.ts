import { expect, test } from '@playwright/test';
import { ACME_USERS, BETA_LEAK_TITLES, BETA_WORKSPACE_ID, loginViaUi } from './helpers.js';

test.describe('Cross-Workspace Denial', () => {
  test('denies acme-ops-only member from viewing beta-studio UI or calling beta-studio APIs', async ({
    page,
  }) => {
    await loginViaUi(page, ACME_USERS.member);

    // 1. UI denial on /w/beta-studio/work-items
    await page.goto('/w/beta-studio/work-items');
    await expect(page.getByRole('heading', { name: 'Access Denied', level: 1 })).toBeVisible();
    await expect(
      page.getByRole('alert').filter({ hasText: 'Workspace Access Denied' }),
    ).toBeVisible();

    const bodyText = await page.locator('body').innerText();
    for (const secretTitle of BETA_LEAK_TITLES) {
      expect(bodyText).not.toContain(secretTitle);
    }

    // 2. UI denial on /w/beta-studio (WorkspaceLayout blocks access before rendering children)
    await page.goto('/w/beta-studio');
    await expect(page.getByRole('heading', { name: 'Access Denied', level: 1 })).toBeVisible();
    await expect(
      page.getByRole('alert').filter({ hasText: 'Workspace Access Denied' }),
    ).toBeVisible();

    // 3. Direct authenticated GET against beta-studio API returns 403 WORKSPACE_ACCESS_DENIED
    const getRes = await page.request.get(`/api/workspaces/${BETA_WORKSPACE_ID}/work-items`);
    expect(getRes.status()).toBe(403);
    const getBody = (await getRes.json()) as { code?: string; data?: unknown };
    expect(getBody.code).toBe('WORKSPACE_ACCESS_DENIED');
    expect(getBody.data).toBeUndefined();

    // 4. Direct authenticated POST against beta-studio API returns 403 WORKSPACE_ACCESS_DENIED
    const postRes = await page.request.post(`/api/workspaces/${BETA_WORKSPACE_ID}/work-items`, {
      headers: {
        Origin: 'http://localhost:3000',
      },
      data: {
        kind: 'task',
        title: 'Unauthorized cross-tenant write',
      },
    });
    expect(postRes.status()).toBe(403);
    const postBody = (await postRes.json()) as { code?: string };
    expect(postBody.code).toBe('WORKSPACE_ACCESS_DENIED');
  });
});
