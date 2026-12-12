import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import path from 'node:path';

const ROOT_DIR = path.resolve(__dirname, '..', '..');
const DATABASE_URL = process.env.E2E_DATABASE_URL ?? process.env.DATABASE_URL;

interface ProvisionedDoctor {
  userId: string;
  doctorProfileId: string;
  email: string;
  password: string;
  fullName: string;
  specialization: string;
}

const RUN_TAG = `${Date.now()}`;
const DOCTOR_PASSWORD = `E2EDocPass#${RUN_TAG.slice(-6)}`;
const PATIENT_PASSWORD = `E2EPatPass#${RUN_TAG.slice(-6)}`;

let doctorA: ProvisionedDoctor;
let doctorB: ProvisionedDoctor;

function assertLiveDatabaseConfigured(): void {
  if (!DATABASE_URL) {
    throw new Error(
      'Live PostgreSQL DATABASE_URL (or E2E_DATABASE_URL) is required for @clinicflow/e2e. Mocked API fallback is not permitted.',
    );
  }
}

function provisionSyntheticDoctor(params: {
  fullName: string;
  email: string;
  password: string;
  specialization: string;
}): ProvisionedDoctor {
  const jwtSecret =
    process.env.JWT_SIGNING_SECRET && process.env.JWT_SIGNING_SECRET.trim().length >= 32
      ? process.env.JWT_SIGNING_SECRET
      : 'e2e-provision-secret-minimum-32-chars!';
  const stdout = execFileSync(
    process.execPath,
    [
      '--import',
      'tsx',
      'src/scripts/provisionDoctor.ts',
      '--name',
      params.fullName,
      '--email',
      params.email,
      '--password',
      params.password,
      '--specialization',
      params.specialization,
    ],
    {
      cwd: path.join(ROOT_DIR, 'apps', 'api'),
      env: {
        ...process.env,
        NODE_ENV: 'test',
        DATABASE_URL: DATABASE_URL!,
        CORS_ORIGIN: 'http://localhost:5173',
        JWT_SIGNING_SECRET: jwtSecret,
      },
      encoding: 'utf8',
    },
  );

  const jsonLine = stdout
    .split(/\r?\n/)
    .map((line) => line.trim())
    .reverse()
    .find((line) => line.startsWith('{'));

  if (!jsonLine) {
    throw new Error(`Unexpected doctor:provision output: ${stdout}`);
  }

  const parsed = JSON.parse(jsonLine) as {
    userId: string;
    doctorProfileId: string;
    email: string;
    specialization: string;
  };

  return {
    userId: parsed.userId,
    doctorProfileId: parsed.doctorProfileId,
    email: parsed.email,
    password: params.password,
    fullName: params.fullName,
    specialization: parsed.specialization,
  };
}

async function seedDefaultWeeklySchedule(
  request: APIRequestContext,
  doctor: ProvisionedDoctor,
): Promise<void> {
  const loginRes = await request.post('http://localhost:5173/api/v1/auth/login', {
    data: { email: doctor.email, password: doctor.password },
  });
  expect(loginRes.ok()).toBeTruthy();

  const csrfRes = await request.get('http://localhost:5173/api/v1/auth/csrf');
  expect(csrfRes.ok()).toBeTruthy();
  const { csrfToken } = (await csrfRes.json()) as { csrfToken: string };

  const weeklyRes = await request.put(
    'http://localhost:5173/api/v1/doctor/schedule/weekly',
    {
      headers: { 'x-csrf-token': csrfToken },
      data: {
        windows: [1, 2, 3, 4, 5, 6].map((dayOfWeek) => ({
          dayOfWeek,
          startTimeIst: '09:00',
          endTimeIst: '17:00',
          isActive: true,
        })),
      },
    },
  );
  expect(weeklyRes.ok()).toBeTruthy();
}

function getNextNonSundayIstDateParts(offsetDays = 1): {
  dateIst: string;
  dayMonth: string;
} {
  const now = new Date();
  const istNowMs = now.getTime() + 330 * 60 * 1000;
  let candidate = new Date(istNowMs + offsetDays * 86_400_000);
  if (candidate.getUTCDay() === 0) {
    candidate = new Date(candidate.getTime() + 86_400_000);
  }
  const yyyy = candidate.getUTCFullYear();
  const mm = String(candidate.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(candidate.getUTCDate()).padStart(2, '0');
  const months = [
    'Jan',
    'Feb',
    'Mar',
    'Apr',
    'May',
    'Jun',
    'Jul',
    'Aug',
    'Sep',
    'Oct',
    'Nov',
    'Dec',
  ];
  return {
    dateIst: `${yyyy}-${mm}-${dd}`,
    dayMonth: `${dd} ${months[candidate.getUTCMonth()]}`,
  };
}

async function loginAsPatient(
  page: Page,
  email: string,
  password: string,
): Promise<void> {
  await page.goto('/login');
  await page.getByLabel(/email address/i).fill(email);
  await page.getByLabel(/^password$/i).fill(password);
  await page.getByRole('button', { name: /^sign in$/i }).click();
  await expect(page).toHaveURL(/\/patient$/);
}

test.describe('ClinicFlow Live End-to-End Verification', () => {
  test.beforeAll(async ({ playwright }) => {
    assertLiveDatabaseConfigured();

    doctorA = provisionSyntheticDoctor({
      fullName: `Dr. E2E Alpha ${RUN_TAG.slice(-4)}`,
      email: `e2e.doc.a.${RUN_TAG}@example.com`,
      password: DOCTOR_PASSWORD,
      specialization: 'General Medicine',
    });

    doctorB = provisionSyntheticDoctor({
      fullName: `Dr. E2E Beta ${RUN_TAG.slice(-4)}`,
      email: `e2e.doc.b.${RUN_TAG}@example.com`,
      password: DOCTOR_PASSWORD,
      specialization: 'Cardiology',
    });

    const ctxA = await playwright.request.newContext();
    await seedDefaultWeeklySchedule(ctxA, doctorA);
    await ctxA.dispose();

    const ctxB = await playwright.request.newContext();
    await seedDefaultWeeklySchedule(ctxB, doctorB);
    await ctxB.dispose();
  });

  test('verifies registration, HttpOnly cookies, CSRF, refresh rotation, and role protection', async ({
    browser,
    isMobile,
  }) => {
    assertLiveDatabaseConfigured();
    const patientEmail = `e2e.pat.sec.${RUN_TAG}@example.com`;

    const patientCtx = await browser.newContext();
    const page = await patientCtx.newPage();

    // Unauthenticated route guards
    await page.goto('/patient');
    await expect(page).toHaveURL(/\/login$/);
    await page.goto('/doctor/queue');
    await expect(page).toHaveURL(/\/doctor\/login$/);

    // Patient registration (blank optional phone)
    await page.goto('/register');
    await page.getByLabel(/full name/i).fill('E2E Synthetic Patient');
    await page.getByLabel(/email address/i).fill(patientEmail);
    await page.getByLabel(/^password$/i).fill(PATIENT_PASSWORD);
    await page.getByLabel(/^confirm password$/i).fill(PATIENT_PASSWORD);
    await page.getByRole('button', { name: /create account/i }).click();
    await expect(page).toHaveURL(/\/patient$/);

    // Inspect cookies (at /api/v1/auth/refresh path so path-scoped HttpOnly cookies are included) and web storage
    const cookies = await patientCtx.cookies('http://localhost:5173/api/v1/auth/refresh');
    const accessCookie = cookies.find((c) => c.name === 'cf_access');
    const refreshCookie = cookies.find((c) => c.name === 'cf_refresh');
    const csrfCookie = cookies.find((c) => c.name === 'cf_csrf');

    expect(accessCookie?.httpOnly).toBe(true);
    expect(accessCookie?.path).toBe('/api');
    expect(refreshCookie?.httpOnly).toBe(true);
    expect(refreshCookie?.path).toBe('/api/v1/auth');
    expect(csrfCookie?.httpOnly).toBe(false);

    const storageCounts = await page.evaluate(() => ({
      local: window.localStorage.length,
      session: window.sessionStorage.length,
    }));
    expect(storageCounts).toEqual({ local: 0, session: 0 });

    // Keyboard accessibility: Skip to main content link is focusable, visible on focus, and targets #main-content
    const skipLink = page.getByRole('link', { name: /skip to main content/i });
    await expect(skipLink).toHaveAttribute('href', '#main-content');
    if (isMobile) {
      await skipLink.focus();
    } else {
      await page.keyboard.press('Tab');
    }
    await expect(skipLink).toBeFocused();
    await expect(skipLink).toBeVisible();

    // Security headers: authenticated /api/v1 responses enforce Cache-Control: no-store
    const meRes = await patientCtx.request.get('http://localhost:5173/api/v1/auth/me');
    expect(meRes.status()).toBe(200);
    expect(meRes.headers()['cache-control'] ?? '').toContain('no-store');

    // CSRF rejection without header
    const noCsrfRes = await patientCtx.request.post(
      'http://localhost:5173/api/v1/appointments',
      { data: { doctorId: doctorA.doctorProfileId, slotStartAt: new Date().toISOString() } },
    );
    expect(noCsrfRes.status()).toBe(403);

    // Role isolation: Patient cannot view Doctor Workspace
    await page.goto('/doctor/queue');
    await expect(page.getByRole('heading', { name: /access restricted/i })).toBeVisible();

    // Refresh flow: drop cf_access cookie only, preserve cf_refresh + cf_csrf, reload /patient/doctors
    await patientCtx.clearCookies({ name: 'cf_access' });
    await page.goto('/patient/doctors');
    await expect(page.getByRole('heading', { name: /find a doctor/i })).toBeVisible();
    const cookiesAfterRefresh = await patientCtx.cookies('http://localhost:5173/api');
    expect(cookiesAfterRefresh.some((c) => c.name === 'cf_access')).toBe(true);

    // Explicit logout clears cookies, revokes server session, and redirects to login
    const desktopSignOut = page.getByRole('button', { name: /sign out/i });
    if (!(await desktopSignOut.isVisible())) {
      await page.getByRole('button', { name: /open navigation menu/i }).click();
    }
    await page.getByRole('button', { name: /sign out/i }).click();
    await expect(page).toHaveURL(/\/login$/);
    const meAfterLogout = await patientCtx.request.get('http://localhost:5173/api/v1/auth/me');
    expect(meAfterLogout.status()).toBe(401);

    await patientCtx.close();

    // Role isolation: Doctor cannot view Patient Portal
    const docCtx = await browser.newContext();
    const docPage = await docCtx.newPage();
    await docPage.goto('/doctor/login');
    await docPage.getByLabel(/clinic email/i).fill(doctorA.email);
    await docPage.getByLabel(/^password$/i).fill(doctorA.password);
    await docPage.getByRole('button', { name: /sign in to workspace/i }).click();
    await expect(docPage).toHaveURL(/\/doctor$/);

    await docPage.goto('/patient/doctors');
    await expect(docPage.getByRole('heading', { name: /access restricted/i })).toBeVisible();
    await docCtx.close();
  });

  test('verifies booking, pre-start cancellation, slot release, concurrent 409 conflict, and cross-doctor non-overlap', async ({
    browser,
  }) => {
    assertLiveDatabaseConfigured();
    const p1Email = `e2e.pat1.${RUN_TAG}@example.com`;
    const p2Email = `e2e.pat2.${RUN_TAG}@example.com`;
    const targetDate = getNextNonSundayIstDateParts(2);

    // Register two synthetic patients via API
    for (const email of [p1Email, p2Email]) {
      const ctx = await browser.newContext();
      const regRes = await ctx.request.post('http://localhost:5173/api/v1/auth/register', {
        data: { fullName: `Synthetic ${email.split('.')[1]}`, email, password: PATIENT_PASSWORD },
      });
      expect(regRes.status()).toBe(201);
      await ctx.close();
    }

    // Patient 1 books 10:00 AM with Doctor A and cancels it -> slot becomes available again
    const ctx1 = await browser.newContext();
    const page1 = await ctx1.newPage();
    await loginAsPatient(page1, p1Email, PATIENT_PASSWORD);

    await page1.goto('/patient/doctors');
    await page1.getByPlaceholder(/search by name or specialization/i).fill(doctorA.fullName);
    await page1.getByRole('link', { name: /view availability/i }).first().click();

    await expect(page1.getByText(/asia\/kolkata/i).first()).toBeVisible();
    await page1.getByRole('radio', { name: new RegExp(targetDate.dayMonth) }).click();
    await page1.getByRole('button', { name: '10:00 AM' }).click();
    await page1.getByRole('button', { name: /continue booking/i }).click();
    await page1.getByRole('button', { name: /confirm booking/i }).click();
    await expect(page1.getByRole('heading', { name: /appointment confirmed/i })).toBeVisible();

    // Verify in My Appointments & Cancel
    await page1.getByRole('link', { name: /view my appointments/i }).click();
    await expect(page1.getByText('10:00 AM – 10:30 AM')).toBeVisible();
    await page1.getByRole('button', { name: /^cancel$/i }).first().click();
    await page1.getByRole('button', { name: /confirm cancellation/i }).click();
    await expect(page1.getByText(/has been cancelled/i)).toBeVisible();

    // Concurrent race between Patient 1 and Patient 2 for Doctor A @ 10:00 AM (now released!)
    const ctx2 = await browser.newContext();
    const page2 = await ctx2.newPage();
    await loginAsPatient(page2, p2Email, PATIENT_PASSWORD);

    for (const p of [page1, page2]) {
      await p.goto(`/patient/doctors/${doctorA.doctorProfileId}`);
      await p.getByRole('radio', { name: new RegExp(targetDate.dayMonth) }).click();
      await p.getByRole('button', { name: '10:00 AM' }).click();
      await p.getByRole('button', { name: /continue booking/i }).click();
    }

    await Promise.all([
      page1.getByRole('button', { name: /confirm booking/i }).click(),
      page2.getByRole('button', { name: /confirm booking/i }).click(),
    ]);

    const outcomeSelector = (p: Page) =>
      p
        .getByRole('heading', { name: /appointment confirmed/i })
        .or(p.getByText(/selected slot could not be booked/i));
    await Promise.all([
      expect(outcomeSelector(page1)).toBeVisible(),
      expect(outcomeSelector(page2)).toBeVisible(),
    ]);

    const p1Won = await page1
      .getByRole('heading', { name: /appointment confirmed/i })
      .isVisible();
    const p2Won = await page2
      .getByRole('heading', { name: /appointment confirmed/i })
      .isVisible();
    expect(Number(p1Won) + Number(p2Won)).toBe(1);

    const loserPage = p1Won ? page2 : page1;
    await expect(
      loserPage.getByText(
        /(requested appointment slot is no longer available|appointment slot is already booked)/i,
      ),
    ).toBeVisible();

    // Winner tries cross-doctor overlap at 10:00 AM with Doctor B -> 409, then adjacent 10:30 AM -> succeeds
    const winnerPage = p1Won ? page1 : page2;
    await winnerPage.goto(`/patient/doctors/${doctorB.doctorProfileId}`);
    await winnerPage.getByRole('radio', { name: new RegExp(targetDate.dayMonth) }).click();
    await winnerPage.getByRole('button', { name: '10:00 AM' }).click();
    await winnerPage.getByRole('button', { name: /continue booking/i }).click();
    await winnerPage.getByRole('button', { name: /confirm booking/i }).click();
    await expect(
      winnerPage.getByText(/already have an overlapping active appointment during this time/i),
    ).toBeVisible();

    // 409 automatically refreshes availability and returns to slot selection
    await winnerPage.getByRole('button', { name: '10:30 AM' }).click();
    await winnerPage.getByRole('button', { name: /continue booking/i }).click();
    await winnerPage.getByRole('button', { name: /confirm booking/i }).click();
    await expect(
      winnerPage.getByRole('heading', { name: /appointment confirmed/i }),
    ).toBeVisible();

    await ctx1.close();
    await ctx2.close();
  });

  test('verifies doctor daily queue, lifecycle transitions, and schedule conflict enforcement', async ({
    browser,
  }) => {
    assertLiveDatabaseConfigured();
    const targetDate = getNextNonSundayIstDateParts(3);
    const patEmail = `e2e.pat.docflow.${RUN_TAG}@example.com`;

    // Register & book one appointment with Doctor B on targetDate @ 11:00 AM (registration sets authenticated cookies in patCtx)
    const patCtx = await browser.newContext();
    const regRes = await patCtx.request.post('http://localhost:5173/api/v1/auth/register', {
      data: { fullName: 'Queue Flow Patient', email: patEmail, password: PATIENT_PASSWORD },
    });
    expect(regRes.status()).toBe(201);
    const patPage = await patCtx.newPage();
    await patPage.goto(`/patient/doctors/${doctorB.doctorProfileId}`);
    await patPage.getByRole('radio', { name: new RegExp(targetDate.dayMonth) }).click();
    await patPage.getByRole('button', { name: '11:00 AM' }).click();
    await patPage.getByRole('button', { name: /continue booking/i }).click();
    await patPage.getByRole('button', { name: /confirm booking/i }).click();
    await expect(patPage.getByRole('heading', { name: /appointment confirmed/i })).toBeVisible();
    await patCtx.close();

    // Doctor B logs in, advances lifecycle BOOKED -> CHECKED_IN -> IN_PROGRESS -> COMPLETED
    const docCtx = await browser.newContext();
    const docPage = await docCtx.newPage();
    await docPage.goto('/doctor/login');
    await docPage.getByLabel(/clinic email/i).fill(doctorB.email);
    await docPage.getByLabel(/^password$/i).fill(doctorB.password);
    await docPage.getByRole('button', { name: /sign in to workspace/i }).click();
    await expect(docPage).toHaveURL(/\/doctor$/);

    await docPage.goto('/doctor/queue');
    await docPage.getByLabel(/queue date/i).fill(targetDate.dateIst);
    await expect(docPage.getByText('Queue Flow Patient')).toBeVisible();

    // Active appointment blocks adding an overlapping blocked window
    await docPage.goto('/doctor/schedule/holidays');
    await docPage.locator('#blk-date').fill(targetDate.dateIst);
    await docPage.locator('#blk-start').selectOption('10:30');
    await docPage.locator('#blk-end').selectOption('12:00');
    await docPage.getByRole('button', { name: /add blocked period/i }).click();
    await expect(docPage.getByRole('alert')).toBeVisible();

    // Advance lifecycle on Queue page and verify Milestone 6 Consultation Notes & AI Summary workflow
    await docPage.goto('/doctor/queue');
    await docPage.getByLabel(/queue date/i).fill(targetDate.dateIst);
    const row = docPage.locator('tr', { hasText: 'Queue Flow Patient' });
    await row.getByRole('button', { name: /check in/i }).click();
    await expect(row.getByText('Checked In')).toBeVisible();
    await row.getByRole('button', { name: /start consultation/i }).click();
    await expect(row.getByText('In Progress')).toBeVisible();

    // Open Appointment Details -> record raw consultation notes -> generate AI draft -> edit & approve
    await row.getByRole('link', { name: /details/i }).click();
    const rawNotesText = 'Synthetic consultation notes: mild fatigue for 2 days, hydration advised.';
    await docPage.getByLabel(/doctor consultation notes/i).fill(rawNotesText);
    await docPage.getByRole('button', { name: /save consultation notes/i }).click();
    await expect(docPage.getByText(/consultation notes saved/i)).toBeVisible();

    await docPage.getByRole('button', { name: /generate ai summary/i }).click();
    const aiEditor = docPage.getByLabel(/review & edit summary before approval/i);
    await expect(aiEditor).toBeVisible();
    const existingDraft = await aiEditor.inputValue();
    await aiEditor.fill(`${existingDraft}\nDoctor verified and reviewed.`);
    await docPage.getByRole('button', { name: /approve & save reviewed summary/i }).click();
    await expect(docPage.getByText(/reviewed & approved/i)).toBeVisible();
    await expect(docPage.getByLabel(/doctor consultation notes/i)).toHaveValue(rawNotesText);

    // Reload to confirm persistence in PostgreSQL and finish lifecycle transition
    await docPage.reload();
    await expect(docPage.getByText(/reviewed & approved/i)).toBeVisible();
    await expect(docPage.getByLabel(/doctor consultation notes/i)).toHaveValue(rawNotesText);
    await docPage.getByRole('button', { name: /complete appointment/i }).click();
    await expect(docPage.getByRole('button', { name: /complete appointment/i })).toBeHidden();
    await expect(docPage.getByText('Completed').first()).toBeVisible();

    // Doctor explicit sign-out works cleanly across desktop & mobile viewports
    const desktopDocSignOut = docPage.getByRole('button', { name: /sign out/i });
    if (!(await desktopDocSignOut.isVisible())) {
      await docPage.getByRole('button', { name: /open navigation menu/i }).click();
    }
    await docPage.getByRole('button', { name: /sign out/i }).click();
    await expect(docPage).toHaveURL(/\/doctor\/login$/);

    await docCtx.close();
  });
});
