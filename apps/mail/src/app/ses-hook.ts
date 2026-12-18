import { handleSesEvent, sesEvents, setEventsConfirmed, topicState } from "@/lib/senders";
import { isSnsUrl, type SnsMessage, topicRegion, verifySnsMessage, xmlValue } from "@/lib/sns";

/*
 * POST /hooks/ses: what Amazon SNS posts for the instance's SES events (PRD 16, item 17). A plain route: SNS
 * signs its messages instead of signing in. Only a message signed by SNS (lib/sns.ts) for this instance's own
 * topic is read; anything else is refused and changes nothing.
 *
 * - SubscriptionConfirmation: GentleMail visits its SubscribeURL (on sns.<region>.amazonaws.com only).
 * - Notification: a bounce or complaint from SES (see handleSesEvent).
 * - UnsubscribeConfirmation: the subscription was removed at AWS; Campaigns → Settings says so.
 */

const MAX_BODY = 256 * 1024;
const refuse = (status = 403) => new Response("Not accepted", { status });

export async function sesHookHandler({ request }: { request: Request }) {
  if (request.method !== "POST") return new Response("Method not allowed", { status: 405, headers: { Allow: "POST" } });
  const body = await request.text();
  if (body.length > MAX_BODY) return refuse(413);
  let m: SnsMessage;
  try {
    m = JSON.parse(body);
  } catch {
    return refuse(400);
  }
  const events = await sesEvents();
  // Only our own topic: a message signed by SNS for someone else's topic is still not ours.
  const topic = events && typeof m?.TopicArn === "string" ? topicState(events, m.TopicArn) : null;
  if (!events || !topic) return refuse();
  if (!(await verifySnsMessage(m))) return refuse();

  // The topic of an account that was left: only for what it reports.
  if (topic === "old" && m.Type !== "Notification") return refuse();

  if (m.Type === "SubscriptionConfirmation") {
    if (!isSnsUrl(m.SubscribeURL, topicRegion(m.TopicArn))) return refuse();
    const res = await fetch(m.SubscribeURL!).catch(() => null);
    if (!res?.ok) return new Response("Couldn't confirm", { status: 502 });
    const arn = xmlValue(await res.text(), "SubscriptionArn");
    await setEventsConfirmed(m.TopicArn, true);
    console.log("SES events: SNS subscription confirmed", arn ?? "");
    return new Response("Confirmed");
  }
  if (m.Type === "UnsubscribeConfirmation") {
    await setEventsConfirmed(m.TopicArn, false);
    return new Response("OK");
  }
  if (m.Type === "Notification") {
    let event: unknown;
    try {
      event = JSON.parse(m.Message);
    } catch {
      return new Response("OK"); // signed, but not an SES event: nothing to do, and SNS mustn't retry it
    }
    if (topic === "current" && !events.confirmed) await setEventsConfirmed(m.TopicArn, true); // events arrive: the subscription works
    await handleSesEvent(event as Parameters<typeof handleSesEvent>[0]);
    return new Response("OK");
  }
  return refuse(400);
}
