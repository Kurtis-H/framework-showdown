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
    if (await element.isDisplayed().catch(() => false)) return element;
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
  // Typing before Flutter has focused the field sometimes drops the text (seen
  // about 1 run in 15 on CI: the field stayed empty). Wait for focus, then
  // check the masked field shows one dot per character, and type again once if
  // not. The retry is logged, so the run still records that it happened.
  await field.waitUntil(async () => (await field.getAttribute("focused")) === "true", {
    timeout: 10_000,
    timeoutMsg: "the API key field never took focus",
  });
  for (let attempt = 1; ; attempt++) {
    await field.setValue(key);
    const typed = ((await field.getText()) ?? "").length;
    if (typed === key.length) break;
    console.log(`signIn: field shows ${typed} characters, expected ${key.length} (attempt ${attempt})`);
    if (attempt === 2) break;
  }
  await driver.hideKeyboard().catch(() => undefined);
  await (await keyButton()).click();
  try {
    await button("Sign out").waitForDisplayed();
  } catch (error) {
    console.log(`signIn: not signed in. On screen: ${await visibleLabels()}`);
    throw error;
  }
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
