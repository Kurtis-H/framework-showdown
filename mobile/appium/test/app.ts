// Helpers for finding things in the Flutter app. Flutter puts visible text in
// accessibility labels (content-desc), and Semantics(identifier:) becomes the
// Android resource-id, so those are what Appium can see.
const APP_ID = "dev.kurtish.booking_mobile";
const API = process.env.API_URL ?? "http://localhost:8000";

export const BUYER_KEY = "key-user-2";
const RIVAL_KEY = "key-user-3";

/** An element whose label or text contains `text`. */
export const byText = (text: string) =>
  $(`//*[contains(@content-desc, ${xpathString(text)}) or contains(@text, ${xpathString(text)})]`);

/** A button whose label is exactly `label`. */
export const button = (label: string) => $(`//android.widget.Button[@content-desc=${xpathString(label)}]`);

/**
 * An element by its Flutter Semantics identifier, scrolled into view first.
 * Swipes the screen until the element shows, like Maestro's scrollUntilVisible.
 * UiScrollable.scrollIntoView missed items further down a Flutter list.
 */
export async function byId(id: string) {
  return scrolledTo($(`android=new UiSelector().resourceId("${id}")`));
}

/** Swipe the screen until `element` shows (at most 8 swipes), then return it. */
export async function scrolledTo(element: ReturnType<typeof $>) {
  for (let swipe = 0; swipe < 8; swipe++) {
    // A short wait, not an instant look: on a busy emulator the screen can
    // still be drawing, and swiping it then scrolls the wrong thing.
    if (await element.waitForDisplayed({ timeout: 1_500 }).then(() => true, () => false)) return element;
    const { width, height } = await driver.getWindowSize();
    await driver.execute("mobile: scrollGesture", {
      left: Math.round(width * 0.1),
      top: Math.round(height * 0.25),
      width: Math.round(width * 0.8),
      height: Math.round(height * 0.45),
      direction: "down",
      percent: 0.6,
    });
  }
  return element;
}

export const idGone = (id: string) =>
  $(`android=new UiSelector().resourceId("${id}")`).waitForExist({ reverse: true });

function xpathString(s: string) {
  if (!s.includes("'")) return `'${s}'`;
  if (!s.includes('"')) return `"${s}"`;
  return `concat('${s.split("'").join(`', "'", '`)}')`;
}

/** Start every scenario from a freshly cleared app, like Maestro's clearState. */
export async function freshApp() {
  await driver.execute("mobile: clearApp", { appId: APP_ID });
  await driver.activateApp(APP_ID);
  // While the app starts, UiAutomator2 can fail to find the window at all and
  // throws instead of waiting. Keep asking for up to a minute.
  const deadline = Date.now() + 60_000;
  for (;;) {
    try {
      await byText("Upcoming events").waitForDisplayed({ timeout: 10_000 });
      return;
    } catch (error) {
      if (Date.now() > deadline) throw error;
      await driver.pause(1_000);
    }
  }
}

/**
 * Open booking-mobile's sign-in screen and its API key form. People sign in by
 * email and password; test tools use the key form behind "Use an API key instead".
 */
export async function openKeyForm() {
  await button("Sign in").click();
  // Wait for the sign-in screen itself before scrolling it. Scrolling while the
  // previous screen was still showing missed the option entirely (CI, 4 Dec).
  await byText("Create an account").waitForDisplayed();
  // The option sits below the email form, off screen on a phone.
  await (await scrolledTo(byText("Use an API key instead"))).click();
  const field = await byId("api-key-field");
  await field.waitForDisplayed();
  return field;
}

/** The key form's submit button, scrolled into view. */
export const keyButton = () => scrolledTo(button("Sign in with the key"));

export async function signIn(key: string) {
  const field = await openKeyForm();
  await field.click();
  // Typing before Flutter has focused the field sometimes drops the text, so
  // wait for focus first.
  await field.waitUntil(async () => (await field.getAttribute("focused")) === "true", {
    timeout: 10_000,
    timeoutMsg: "the API key field never took focus",
  });
  await typeInto(field, key);
  await driver.hideKeyboard().catch(() => undefined);
  await (await keyButton()).click();
  try {
    await button("Sign out").waitForDisplayed();
  } catch (error) {
    console.log(`signIn: not signed in. On screen: ${await visibleLabels()}`);
    throw error;
  }
}

/** The masked field's length as Appium reads it (one dot per character). */
const shown = async (field: Awaited<ReturnType<typeof byId>>) => ((await field.getText()) ?? "").length;

/**
 * Type `text` into a masked field and make sure it holds exactly that.
 *
 * The field's text can lag behind what was typed, so a check made straight
 * after typing can read 0 and wrongly decide the text was lost. Typing again
 * on top then doubled it (CI, 4 Dec: 20 characters for a 10-character key,
 * so sign-in failed). Now each attempt starts from an empty field, and waits
 * for the read-back to settle before judging it. Retries are logged, so the
 * run still records that they happened.
 */
async function typeInto(field: Awaited<ReturnType<typeof byId>>, text: string) {
  for (let attempt = 1; attempt <= 3; attempt++) {
    await field.clearValue();
    await field.waitUntil(async () => (await shown(field)) === 0, {
      timeout: 5_000,
      timeoutMsg: `the field didn't clear (shows ${await shown(field)} characters)`,
    });
    await field.addValue(text);
    const settled = await field
      .waitUntil(async () => (await shown(field)) === text.length, { timeout: 5_000 })
      .then(() => true, () => false);
    if (settled) return;
    console.log(`signIn: field shows ${await shown(field)} characters, expected ${text.length} (attempt ${attempt})`);
  }
  throw new Error(`couldn't type ${text.length} characters into the field after 3 attempts`);
}

/** Every label and text on screen, for failure messages. */
async function visibleLabels(): Promise<string> {
  const source = await driver.getPageSource().catch(() => "");
  const labels = [...source.matchAll(/(?:content-desc|text)="([^"]+)"/g)].map((m) => m[1]);
  return JSON.stringify(labels.slice(0, 30));
}

/** Fresh events are on page 2 (see plan/test-plan.md). */
export async function openEvent(id: number) {
  await button("Next").click();
  await byText("Page 2 of").waitForDisplayed();
  await (await byId(`event-${id}`)).click();
  await byText("Choose your seats").waitForDisplayed();
}

export async function newEvent(name: string, seats: number, priceCents = 3500) {
  const created = await fetch(`${API}/admin/events`, {
    method: "POST",
    headers: { "X-API-Key": "key-admin", "Content-Type": "application/json" },
    body: JSON.stringify({ name, venue: "Showdown Hall", starts_at: "2027-06-01T19:00:00Z", seats, price_cents: priceCents }),
  });
  if (created.status !== 201) throw new Error(`creating an event: ${created.status} ${await created.text()}`);
  const { id } = (await created.json()) as { id: number };
  const listed = await fetch(`${API}/events/${id}/seats?limit=100`);
  const seatIds = ((await listed.json()) as { items: { id: number }[] }).items.map((s) => s.id);
  return { id, seatIds };
}

export async function rivalBuys(seatId: number) {
  const res = await fetch(`${API}/orders`, {
    method: "POST",
    headers: { "X-API-Key": RIVAL_KEY, "Content-Type": "application/json" },
    body: JSON.stringify({ seat_ids: [seatId] }),
  });
  if (res.status !== 201) throw new Error(`rival order: ${res.status} ${await res.text()}`);
}
