import React, { useState, useMemo, useRef, useEffect, useCallback } from "react";
import {
  PieChart, Pie, Cell, BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip,
  ResponsiveContainer, LineChart, Line, Legend,
} from "recharts";
import {
  Search, AlertTriangle, TrendingUp, Send, Sparkles, Clock, Users,
  ChevronRight, Terminal, Activity, Filter, CheckCircle2, RotateCcw,
} from "lucide-react";

/* ---------------------------------------------------------------------- */
/* Live backend                                                            */
/* ---------------------------------------------------------------------- */
const API_BASE = "https://customer-support-ai-platform.onrender.com";
// Render's free tier sleeps after inactivity — the first request after a
// while can take 30-50s to wake it back up. Every fetch below accounts for
// that with a loading state instead of assuming an instant response.

function normalizeTicket(t) {
  return {
    id: t.id != null ? `TCK-${t.id}` : t.id,
    dbId: t.id,
    customer: t.customer,
    text: t.text,
    category: t.category,
    sentiment: t.sentiment,
    sentimentScore: t.sentiment_score,
    priority: t.priority,
    slaRisk: t.sla_risk,
    department: t.department,
    response: t.suggested_response,
    status: t.status,
    agent: t.agent || "Unassigned",
    source: t.source,
    createdAt: new Date(t.created_at),
    resolvedAt: t.resolved_at ? new Date(t.resolved_at) : null,
    firstResponseMin: t.first_response_min || null,
    csat: t.csat || null,
  };
}

/* ---------------------------------------------------------------------- */
/* Deterministic RNG so the demo dataset is stable across renders          */
/* ---------------------------------------------------------------------- */
function mulberry32(seed) {
  return function () {
    seed |= 0; seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const rng = mulberry32(20260822);
const pick = (arr) => arr[Math.floor(rng() * arr.length)];
const randInt = (a, b) => Math.floor(rng() * (b - a + 1)) + a;

/* ---------------------------------------------------------------------- */
/* AI Engine — category / sentiment / priority / SLA / department / reply  */
/* ---------------------------------------------------------------------- */
const CATEGORY_KEYWORDS = {
  Payment: [["deducted", 4], ["payment failed", 4], ["charged twice", 4], ["double charged", 4],
    ["gateway", 3], ["debited", 3], ["transaction failed", 4], ["payment", 2], ["charge", 2], ["amount deducted", 4]],
  Refund: [["refund", 4], ["money back", 3], ["reimburse", 3], ["refund status", 4], ["cash back", 2], ["return my money", 4]],
  Delivery: [["not delivered", 4], ["late delivery", 3], ["courier", 3], ["tracking", 2], ["out for delivery", 2],
    ["shipment", 2], ["package", 2], ["delivery", 2], ["wrong address", 3]],
  Account: [["login", 3], ["password", 3], ["otp", 3], ["locked out", 4], ["verify my account", 4],
    ["sign in", 3], ["2fa", 3], ["account", 2], ["profile", 1]],
  Technical: [["app crash", 4], ["crashing", 4], ["not working", 3], ["bug", 3], ["error", 2], ["glitch", 3],
    ["freezes", 3], ["server error", 4], ["404", 3], ["loading forever", 3]],
  Product: [["defective", 4], ["damaged", 4], ["wrong item", 4], ["broken", 3], ["poor quality", 3],
    ["size issue", 2], ["missing parts", 3], ["item received", 2]],
  Complaint: [["worst service", 5], ["disappointed", 3], ["unacceptable", 4], ["rude", 3], ["never again", 4],
    ["escalate", 3], ["consumer court", 5], ["complaint", 2]],
};
const DEPARTMENT_MAP = {
  Payment: "Finance", Refund: "Finance", Delivery: "Logistics", Account: "Tech Support",
  Technical: "Tech Support", Product: "Quality & Fulfillment", Complaint: "Customer Relations",
  "General Inquiry": "Customer Relations",
};
const NEGATIVE_WORDS = ["worst", "terrible", "awful", "unacceptable", "disappointed", "frustrated", "furious",
  "angry", "scam", "fraud", "never again", "rude", "useless", "pathetic", "horrible", "disgusted"];
const POSITIVE_WORDS = ["thanks", "thank you", "great", "appreciate", "good", "happy", "excellent", "resolved", "helpful"];
const VERY_NEGATIVE_WORDS = ["scam", "fraud", "legal action", "consumer court", "worst service", "never again", "disgusted"];
const URGENCY_WORDS = ["urgent", "asap", "immediately", "right now", "emergency", "critical"];

function classify(text) {
  const lower = text.toLowerCase();
  const scores = {};
  for (const [cat, kws] of Object.entries(CATEGORY_KEYWORDS)) {
    let s = 0;
    for (const [kw, w] of kws) if (lower.includes(kw)) s += w;
    scores[cat] = s;
  }
  const ranked = Object.entries(scores).sort((a, b) => b[1] - a[1]);
  const category = ranked[0][1] > 0 ? ranked[0][0] : "General Inquiry";
  return { scores, category };
}

function analyzeSentiment(text) {
  const lower = text.toLowerCase();
  let score = 0;
  POSITIVE_WORDS.forEach((w) => { if (lower.includes(w)) score += 1; });
  NEGATIVE_WORDS.forEach((w) => { if (lower.includes(w)) score -= 1; });
  VERY_NEGATIVE_WORDS.forEach((w) => { if (lower.includes(w)) score -= 2; });
  if ((text.match(/!/g) || []).length >= 2) score -= 1;
  let bucket = "Neutral";
  if (score <= -3) bucket = "Very Negative";
  else if (score < 0) bucket = "Negative";
  else if (score > 0) bucket = "Positive";
  return { score, bucket };
}

function detectPriority(category, sentiment, text) {
  const lower = text.toLowerCase();
  let s = 0;
  if (["Payment", "Refund"].includes(category)) s += 2;
  if (category === "Complaint") s += 2;
  if (sentiment.bucket === "Very Negative") s += 3;
  else if (sentiment.bucket === "Negative") s += 1;
  URGENCY_WORDS.forEach((w) => { if (lower.includes(w)) s += 2; });
  if (/(₹|\$|rs\.?)\s?[\d,]{3,}/i.test(text)) s += 2;
  if (/refund|deducted|charged/.test(lower) && /not|never|didn'?t/.test(lower)) s += 1;
  if (s >= 7) return "CRITICAL";
  if (s >= 4) return "HIGH";
  if (s >= 2) return "MEDIUM";
  return "LOW";
}

function predictSLA(priority, queueLoad) {
  const base = { CRITICAL: 88, HIGH: 66, MEDIUM: 40, LOW: 14 }[priority];
  const jitter = Math.round((rng() - 0.5) * 16);
  const loadBump = Math.min(10, Math.round(queueLoad * 1.5));
  return Math.max(2, Math.min(98, base + jitter + loadBump));
}

const RESPONSE_TEMPLATES = {
  Payment: "We've received your payment-related report. Our finance team is verifying the transaction against the payment gateway logs and will confirm the status within 24 hours. If the deduction is confirmed without order confirmation, a reversal will be initiated automatically.",
  Refund: "Your refund request has been logged. We're validating it against the original transaction and will process eligible refunds to the original payment method within 5-7 business days.",
  Delivery: "We're sorry for the delivery trouble. We've pinged the courier partner for the latest scan location and will share a revised delivery estimate shortly.",
  Account: "We understand account access issues are urgent. We've flagged this for identity verification — please check for a secure reset link, and our team will assist if it doesn't arrive within 15 minutes.",
  Technical: "Thanks for flagging this. Our engineering team has been notified of the issue and is reproducing it on their end. We'll follow up with a fix or workaround shortly.",
  Product: "We're sorry the item didn't meet expectations. We've started a quality review and will arrange a replacement or refund based on your preference.",
  Complaint: "We're sorry your experience fell short of what we aim for. This has been escalated to a senior support lead who will personally follow up.",
  "General Inquiry": "Thanks for reaching out. We're reviewing your message and will get back to you with the information you need shortly.",
};

function suggestedResponse(category, sentiment) {
  const opener = sentiment.bucket === "Very Negative"
    ? "We sincerely apologize for the trouble this has caused — "
    : sentiment.bucket === "Negative"
      ? "Sorry for the inconvenience — "
      : "";
  return opener + RESPONSE_TEMPLATES[category];
}

function runClassifier(text, queueLoad = 0) {
  const { category, scores } = classify(text);
  const sentiment = analyzeSentiment(text);
  const priority = detectPriority(category, sentiment, text);
  const slaRisk = predictSLA(priority, queueLoad);
  const department = DEPARTMENT_MAP[category];
  const response = suggestedResponse(category, sentiment);
  return { category, scores, sentiment, priority, slaRisk, department, response };
}

/* ---------------------------------------------------------------------- */
/* Seed dataset — 14 days, deliberate Payment/Gateway X spike in week 2    */
/* ---------------------------------------------------------------------- */
const SAMPLE_TEXTS = {
  Payment: [
    "Money has been deducted from my account but my order is still showing cancelled.",
    "Payment failed but the amount was debited from my bank instantly.",
    "I was charged twice for the same order, please check Gateway X immediately.",
    "Transaction failed on checkout but Gateway X still deducted the amount.",
    "Rs. 4500 deducted, order not confirmed. Gateway X seems broken again.",
    "Amount deducted via Gateway X but no confirmation email received.",
  ],
  Refund: [
    "It has been 10 days and I still haven't received my refund.",
    "Please process my refund, the item was returned last week.",
    "Refund status shows pending since 5 days, please update.",
    "I want my money back, the product was completely wrong.",
  ],
  Delivery: [
    "My package has been stuck in transit for 6 days now.",
    "Order was supposed to arrive yesterday, tracking hasn't updated.",
    "Courier marked it delivered but I never received the package.",
    "Wrong address used by courier, package undelivered.",
  ],
  Account: [
    "I can't log in, it keeps asking for OTP that never arrives.",
    "My account got locked out after multiple login attempts.",
    "Password reset link isn't working, please help urgently.",
    "Unable to verify my account, 2FA code not received.",
  ],
  Technical: [
    "The app keeps crashing every time I open the cart page.",
    "Getting a server error 404 when I try to checkout.",
    "Page keeps loading forever, nothing works on the website.",
    "App is crashing repeatedly since the last update, very buggy.",
  ],
  Product: [
    "The product I received is damaged and looks defective.",
    "Wrong item received, ordered a size medium got a large.",
    "Poor quality product, broken on arrival with missing parts.",
  ],
  Complaint: [
    "This is the worst service I have ever experienced, totally unacceptable.",
    "Extremely disappointed, the support agent was rude and unhelpful.",
    "I will never order from you again, escalating this to consumer court.",
  ],
};
const CUSTOMER_NAMES = ["Aarav Mehta", "Priya Nair", "Rohan Kapoor", "Sneha Iyer", "Karan Shah", "Meera Joshi",
  "Vikram Rao", "Ananya Das", "Rajesh Kumar", "Isha Verma", "Arjun Malhotra", "Divya Pillai", "Nikhil Bansal",
  "Pooja Reddy", "Siddharth Jain", "Kavya Menon"];
const AGENTS = ["Ritu Sharma", "Amit Desai", "Fatima Sheikh", "Dev Patel", "Lakshmi Narayan"];

function daysAgo(n) {
  const d = new Date(2026, 7, 22); // Aug 22, 2026
  d.setDate(d.getDate() - n);
  return d;
}
function fmtDate(d) {
  return d.toLocaleDateString("en-IN", { day: "2-digit", month: "short" });
}

function buildSeedTickets() {
  const tickets = [];
  let idCounter = 1000;
  const categories = Object.keys(SAMPLE_TEXTS);

  for (let dayOffset = 13; dayOffset >= 0; dayOffset--) {
    const isRecentWeek = dayOffset < 7;
    const ticketsToday = randInt(3, 6);
    for (let i = 0; i < ticketsToday; i++) {
      let cat = pick(categories);
      // deliberate spike: recent week gets ~2.4x more Payment tickets
      if (isRecentWeek && rng() < 0.34) cat = "Payment";

      let text = pick(SAMPLE_TEXTS[cat]);
      if (cat === "Payment" && isRecentWeek && rng() < 0.65 && !text.includes("Gateway X")) {
        text = text + " (Gateway X again.)";
      }

      const { category, sentiment, priority, department, response } = runClassifier(text, randInt(0, 6));
      const created = daysAgo(dayOffset);
      created.setHours(randInt(8, 20), randInt(0, 59));
      const isResolved = rng() < 0.62 && dayOffset > 0;
      const reopened = isResolved && rng() < 0.1;
      const resolutionHours = randInt(2, 48);
      const resolved = isResolved ? new Date(created.getTime() + resolutionHours * 3600 * 1000) : null;

      tickets.push({
        id: `TCK-${idCounter++}`,
        customer: pick(CUSTOMER_NAMES),
        text,
        category,
        sentiment: sentiment.bucket,
        sentimentScore: sentiment.score,
        priority,
        slaRisk: predictSLA(priority, randInt(0, 6)),
        department,
        response,
        status: isResolved ? (reopened ? "Reopened" : "Resolved") : pick(["Open", "In Progress"]),
        agent: pick(AGENTS),
        createdAt: created,
        resolvedAt: resolved,
        firstResponseMin: randInt(4, 90),
        csat: isResolved ? randInt(2, 5) : null,
      });
    }
  }
  return tickets.sort((a, b) => b.createdAt - a.createdAt);
}

/* ---------------------------------------------------------------------- */
/* Visual tokens                                                           */
/* ---------------------------------------------------------------------- */
const PRIORITY_COLOR = { CRITICAL: "#F0525A", HIGH: "#F2A93B", MEDIUM: "#3FD6C0", LOW: "#6B7686" };
const SENTIMENT_COLOR = { "Very Negative": "#F0525A", Negative: "#F2A93B", Neutral: "#6B7686", Positive: "#3FD6C0" };
const CATEGORY_COLOR = {
  Payment: "#8B7CF6", Refund: "#5DCAA5", Delivery: "#378ADD", Account: "#F2A93B",
  Technical: "#F0525A", Product: "#D4537E", Complaint: "#EF9F27", "General Inquiry": "#6B7686",
};

function Badge({ color, children, mono }) {
  return (
    <span style={{
      display: "inline-flex", alignItems: "center", gap: 4, padding: "2px 8px",
      borderRadius: 4, fontSize: 11, fontWeight: 600, letterSpacing: 0.3,
      color: color, background: color + "1E", border: `1px solid ${color}55`,
      fontFamily: mono ? "'JetBrains Mono', monospace" : "inherit", whiteSpace: "nowrap",
    }}>{children}</span>
  );
}

/* ---------------------------------------------------------------------- */
/* Ask-the-dashboard analytical engine                                     */
/* ---------------------------------------------------------------------- */
function analyzeQuestion(question, tickets) {
  const q = question.toLowerCase();
  const latest = tickets.reduce((m, t) => (t.createdAt > m ? t.createdAt : m), new Date(0));
  const cutoffRecent = new Date(latest.getTime() - 7 * 86400000);
  const cutoffPrev = new Date(latest.getTime() - 14 * 86400000);
  const recent = tickets.filter((t) => t.createdAt > cutoffRecent);
  const prev = tickets.filter((t) => t.createdAt <= cutoffRecent && t.createdAt > cutoffPrev);

  const countBy = (list, key) => list.reduce((acc, t) => { acc[t[key]] = (acc[t[key]] || 0) + 1; return acc; }, {});

  if (/increas|spike|rising|why|surge|more tickets|went up/.test(q)) {
    const recCat = countBy(recent, "category");
    const prevCat = countBy(prev, "category");
    let best = null;
    for (const cat of Object.keys(recCat)) {
      const r = recCat[cat] || 0, p = prevCat[cat] || 0;
      if (p === 0 && r < 3) continue;
      const pct = p === 0 ? 100 : Math.round(((r - p) / p) * 100);
      if (!best || pct > best.pct) best = { cat, pct, r, p };
    }
    if (best && best.pct > 0) {
      const catTickets = recent.filter((t) => t.category === best.cat);
      const gatewayMentions = catTickets.filter((t) => /gateway x/i.test(t.text)).length;
      const unresolvedInCat = catTickets.filter((t) => t.status === "Open" || t.status === "In Progress").length;
      let reason = "";
      if (gatewayMentions > 0) {
        reason = ` Root cause traced to failures in Gateway X, mentioned in ${gatewayMentions} of the ${best.r} recent ${best.cat.toLowerCase()} tickets.`;
      }
      return `${best.cat} tickets increased ${best.pct}% this week (${best.p} \u2192 ${best.r}), the largest driver of new ticket volume.${reason} ${unresolvedInCat} of these remain unresolved and are the primary contributor to the overall unresolved backlog.`;
    }
    const totalUnresolvedRecent = recent.filter((t) => t.status !== "Resolved").length;
    const totalUnresolvedPrev = prev.filter((t) => t.status !== "Resolved").length;
    return `Unresolved tickets moved from ${totalUnresolvedPrev} to ${totalUnresolvedRecent} week-over-week. No single category shows a sharp spike \u2014 the increase is spread fairly evenly across categories.`;
  }

  if (/sentiment|angry|negative|happy|mood/.test(q)) {
    const negRecent = recent.filter((t) => t.sentiment === "Negative" || t.sentiment === "Very Negative").length;
    const negPrev = prev.filter((t) => t.sentiment === "Negative" || t.sentiment === "Very Negative").length;
    const pctRecent = recent.length ? Math.round((negRecent / recent.length) * 100) : 0;
    const pctPrev = prev.length ? Math.round((negPrev / prev.length) * 100) : 0;
    const byDept = countBy(recent.filter((t) => t.sentiment === "Very Negative"), "department");
    const worstDept = Object.entries(byDept).sort((a, b) => b[1] - a[1])[0];
    return `${pctRecent}% of tickets this week carry negative or very negative sentiment, versus ${pctPrev}% the previous week.${worstDept ? ` ${worstDept[0]} is seeing the most severe sentiment, with ${worstDept[1]} very-negative tickets.` : ""}`;
  }

  if (/sla|breach/.test(q)) {
    const atRisk = tickets.filter((t) => t.slaRisk >= 80 && t.status !== "Resolved");
    const avgRisk = Math.round(tickets.reduce((s, t) => s + t.slaRisk, 0) / tickets.length);
    const byDept = countBy(atRisk, "department");
    const worstDept = Object.entries(byDept).sort((a, b) => b[1] - a[1])[0];
    return `${atRisk.length} open tickets currently have an SLA breach probability of 80% or higher. Average SLA risk across all tickets is ${avgRisk}%.${worstDept ? ` ${worstDept[0]} holds the most at-risk tickets (${worstDept[1]}).` : ""}`;
  }

  if (/agent|perform|best|worst|csat/.test(q)) {
    const stats = {};
    tickets.forEach((t) => {
      stats[t.agent] = stats[t.agent] || { solved: 0, csatSum: 0, csatN: 0, reopened: 0, total: 0 };
      stats[t.agent].total += 1;
      if (t.status === "Resolved" || t.status === "Reopened") stats[t.agent].solved += 1;
      if (t.csat) { stats[t.agent].csatSum += t.csat; stats[t.agent].csatN += 1; }
      if (t.status === "Reopened") stats[t.agent].reopened += 1;
    });
    const ranked = Object.entries(stats).map(([name, s]) => ({
      name, avgCsat: s.csatN ? (s.csatSum / s.csatN).toFixed(1) : "N/A", solved: s.solved,
    })).sort((a, b) => b.avgCsat - a.avgCsat);
    const top = ranked[0], bottom = ranked[ranked.length - 1];
    return `${top.name} leads on customer satisfaction with an average CSAT of ${top.avgCsat}/5 across ${top.solved} resolved tickets. ${bottom.name} has the lowest average CSAT at ${bottom.avgCsat}/5 \u2014 worth a coaching check-in.`;
  }

  if (/priority|critical/.test(q)) {
    const critical = tickets.filter((t) => t.priority === "CRITICAL" && t.status !== "Resolved");
    const byCat = countBy(critical, "category");
    const top = Object.entries(byCat).sort((a, b) => b[1] - a[1])[0];
    return `There are ${critical.length} open CRITICAL priority tickets right now.${top ? ` ${top[0]} accounts for the largest share (${top[1]} tickets).` : ""}`;
  }

  // fallback general summary
  const unresolved = tickets.filter((t) => t.status !== "Resolved").length;
  const topCat = Object.entries(countBy(tickets, "category")).sort((a, b) => b[1] - a[1])[0];
  const avgRisk = Math.round(tickets.reduce((s, t) => s + t.slaRisk, 0) / tickets.length);
  return `Right now there are ${unresolved} unresolved tickets out of ${tickets.length} total. ${topCat[0]} is the leading category (${topCat[1]} tickets), and average SLA breach risk across the queue is ${avgRisk}%. Try asking about "why unresolved tickets increased", "sentiment this week", "SLA risk", or "agent performance" for a deeper cut.`;
}

/* ---------------------------------------------------------------------- */
/* Main component                                                          */
/* ---------------------------------------------------------------------- */
export default function SupportOpsConsole() {
  const [tickets, setTickets] = useState([]);
  const [connection, setConnection] = useState("connecting"); // connecting | live | offline
  const [submitting, setSubmitting] = useState(false);
  const [composerText, setComposerText] = useState("");
  const [composerCustomer, setComposerCustomer] = useState("");
  const [trace, setTrace] = useState(null);
  const [selectedId, setSelectedId] = useState(null);
  const [filterCategory, setFilterCategory] = useState("All");
  const [filterPriority, setFilterPriority] = useState("All");
  const [search, setSearch] = useState("");
  const [question, setQuestion] = useState("");
  const [insight, setInsight] = useState(null);
  const [insightLoading, setInsightLoading] = useState(false);
  const [responseDraft, setResponseDraft] = useState("");
  const [updating, setUpdating] = useState(false);
  const debounceRef = useRef(null);

  const loadTickets = useCallback(async () => {
    try {
      const res = await fetch(`${API_BASE}/tickets?limit=200`);
      if (!res.ok) throw new Error("bad response");
      const data = await res.json();
      setTickets(data.map(normalizeTicket));
      setConnection("live");
    } catch (err) {
      // Render free tier can take 30-50s to wake from sleep on the first
      // request — fall back to a local demo dataset so the console still
      // shows something useful while that happens, rather than a blank page.
      setTickets((prev) => (prev.length ? prev : buildSeedTickets()));
      setConnection("offline");
    }
  }, []);

  useEffect(() => {
    loadTickets();
    // Render's cold start can take a while — retry once after 8s in case
    // the first attempt hit a sleeping instance.
    const retry = setTimeout(loadTickets, 8000);
    return () => clearTimeout(retry);
  }, [loadTickets]);

  // live classification trace while composing
  useEffect(() => {
    if (!composerText || composerText.trim().length < 8) { setTrace(null); return; }
    if (debounceRef.current) clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(() => {
      const openLoad = tickets.filter((t) => t.status === "Open" || t.status === "In Progress").length;
      setTrace(runClassifier(composerText, Math.min(6, Math.round(openLoad / 8))));
    }, 250);
    return () => clearTimeout(debounceRef.current);
  }, [composerText, tickets]);

  const submitTicket = async () => {
    if (!composerText.trim() || !trace) return;
    setSubmitting(true);
    const customer = composerCustomer.trim() || "New Customer";
    const text = composerText.trim();

    if (connection === "live") {
      try {
        const res = await fetch(`${API_BASE}/tickets/ingest`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ source: "manual", customer, text }),
        });
        const data = await res.json();
        if (data.ticket) {
          setTickets((prev) => [normalizeTicket(data.ticket), ...prev]);
          setSelectedId(`TCK-${data.ticket.id}`);
        }
      } catch (err) {
        setConnection("offline");
      }
    }

    if (connection !== "live") {
      // offline fallback: same classifier logic, kept local
      const newTicket = {
        id: `TCK-${1000 + tickets.length + randInt(100, 999)}`,
        customer, text,
        category: trace.category, sentiment: trace.sentiment.bucket,
        sentimentScore: trace.sentiment.score, priority: trace.priority,
        slaRisk: trace.slaRisk, department: trace.department, response: trace.response,
        status: "Open", agent: pick(AGENTS), createdAt: new Date(),
        resolvedAt: null, firstResponseMin: null, csat: null,
      };
      setTickets((prev) => [newTicket, ...prev]);
      setSelectedId(newTicket.id);
    }

    setComposerText("");
    setComposerCustomer("");
    setTrace(null);
    setSubmitting(false);
  };

  const filteredTickets = useMemo(() => {
    return tickets.filter((t) => {
      if (filterCategory !== "All" && t.category !== filterCategory) return false;
      if (filterPriority !== "All" && t.priority !== filterPriority) return false;
      if (search && !(`${t.customer} ${t.text} ${t.id}`.toLowerCase().includes(search.toLowerCase()))) return false;
      return true;
    });
  }, [tickets, filterCategory, filterPriority, search]);

  const kpis = useMemo(() => {
    const open = tickets.filter((t) => t.status === "Open" || t.status === "In Progress").length;
    const critical = tickets.filter((t) => t.priority === "CRITICAL" && t.status !== "Resolved").length;
    const avgRisk = Math.round(tickets.reduce((s, t) => s + t.slaRisk, 0) / tickets.length);
    const negPct = Math.round((tickets.filter((t) => t.sentiment === "Negative" || t.sentiment === "Very Negative").length / tickets.length) * 100);
    return { total: tickets.length, open, critical, avgRisk, negPct };
  }, [tickets]);

  const categoryDist = useMemo(() => {
    const c = {};
    tickets.forEach((t) => { c[t.category] = (c[t.category] || 0) + 1; });
    return Object.entries(c).map(([name, value]) => ({ name, value }));
  }, [tickets]);

  const priorityDist = useMemo(() => {
    const order = ["LOW", "MEDIUM", "HIGH", "CRITICAL"];
    const c = { LOW: 0, MEDIUM: 0, HIGH: 0, CRITICAL: 0 };
    tickets.forEach((t) => { c[t.priority] += 1; });
    return order.map((k) => ({ name: k, value: c[k] }));
  }, [tickets]);

  const dailyVolume = useMemo(() => {
    const byDay = {};
    tickets.forEach((t) => {
      const key = fmtDate(t.createdAt);
      byDay[key] = byDay[key] || { date: key, total: 0, payment: 0, sortKey: t.createdAt.getTime() - (t.createdAt.getHours() * 3600000 + t.createdAt.getMinutes() * 60000) };
      byDay[key].total += 1;
      if (t.category === "Payment") byDay[key].payment += 1;
    });
    return Object.values(byDay).sort((a, b) => a.sortKey - b.sortKey);
  }, [tickets]);

  const agentStats = useMemo(() => {
    const stats = {};
    AGENTS.forEach((a) => { stats[a] = { solved: 0, csatSum: 0, csatN: 0, reopened: 0, total: 0, resMin: 0, resN: 0, frSum: 0, frN: 0 }; });
    tickets.forEach((t) => {
      const s = stats[t.agent]; if (!s) return;
      s.total += 1;
      if (t.status === "Resolved" || t.status === "Reopened") s.solved += 1;
      if (t.csat) { s.csatSum += t.csat; s.csatN += 1; }
      if (t.status === "Reopened") s.reopened += 1;
      if (t.resolvedAt) { s.resMin += (t.resolvedAt - t.createdAt) / 3600000; s.resN += 1; }
      if (t.firstResponseMin) { s.frSum += t.firstResponseMin; s.frN += 1; }
    });
    return AGENTS.map((a) => ({
      name: a,
      solved: stats[a].solved,
      avgRes: stats[a].resN ? (stats[a].resMin / stats[a].resN).toFixed(1) : "\u2014",
      avgFR: stats[a].frN ? Math.round(stats[a].frSum / stats[a].frN) : "\u2014",
      csat: stats[a].csatN ? (stats[a].csatSum / stats[a].csatN).toFixed(1) : "\u2014",
      reopenRate: stats[a].total ? Math.round((stats[a].reopened / stats[a].total) * 100) : 0,
    })).sort((a, b) => b.solved - a.solved);
  }, [tickets]);

  const askDashboard = () => {
    if (!question.trim()) return;
    setInsightLoading(true);
    setTimeout(() => {
      setInsight({ q: question, a: analyzeQuestion(question, tickets) });
      setInsightLoading(false);
    }, 550);
  };

  const selected = tickets.find((t) => t.id === selectedId);

  useEffect(() => {
    if (selected) setResponseDraft(selected.response);
  }, [selectedId]); // eslint-disable-line react-hooks/exhaustive-deps

  const updateTicket = async (patch) => {
    if (!selected) return;
    setUpdating(true);
    if (selected.dbId != null && connection === "live") {
      try {
        const res = await fetch(`${API_BASE}/tickets/${selected.dbId}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(patch),
        });
        const data = await res.json();
        if (data.ticket) {
          const updated = normalizeTicket(data.ticket);
          setTickets((prev) => prev.map((t) => (t.id === selected.id ? updated : t)));
        }
      } catch (err) {
        setConnection("offline");
      }
    } else {
      // offline / demo ticket — update locally only
      setTickets((prev) => prev.map((t) => (t.id === selected.id ? {
        ...t,
        status: patch.status ?? t.status,
        agent: patch.agent ?? t.agent,
        response: patch.suggested_response ?? t.response,
        resolvedAt: patch.status === "Resolved" ? new Date() : patch.status ? null : t.resolvedAt,
      } : t)));
    }
    setUpdating(false);
  };

  const ink = "#0B0E14", panel = "#131822", panel2 = "#0F1319", border = "#1E2530",
    text = "#E7ECF3", muted = "#8592A6", accent = "#3FD6C0", violet = "#8B7CF6";

  return (
    <div style={{
      background: ink, color: text, minHeight: "100vh", fontFamily: "'Inter', system-ui, sans-serif",
      padding: "24px 28px", boxSizing: "border-box",
    }}>
      <style>{`
        @import url('https://fonts.googleapis.com/css2?family=Space+Grotesk:wght@500;600;700&family=Inter:wght@400;500;600&family=JetBrains+Mono:wght@400;500&display=swap');
        * { box-sizing: border-box; }
        ::placeholder { color: #566072; }
        .sc-scroll::-webkit-scrollbar { width: 6px; height: 6px; }
        .sc-scroll::-webkit-scrollbar-thumb { background: #2A3340; border-radius: 3px; }
        .sc-row:hover { background: #161C26 !important; cursor: pointer; }
      `}</style>

      {/* HEADER */}
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 22 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
          <div style={{ width: 34, height: 34, borderRadius: 8, background: `linear-gradient(135deg, ${accent}, ${violet})`, display: "flex", alignItems: "center", justifyContent: "center" }}>
            <Activity size={18} color="#0B0E14" strokeWidth={2.5} />
          </div>
          <div>
            <div style={{ fontFamily: "'Space Grotesk', sans-serif", fontSize: 18, fontWeight: 700, letterSpacing: -0.2 }}>SupportOps Triage Console</div>
            <div style={{ fontSize: 12, color: muted, fontFamily: "'JetBrains Mono', monospace", display: "flex", alignItems: "center", gap: 6 }}>
              <span style={{
                width: 7, height: 7, borderRadius: "50%",
                background: connection === "live" ? accent : connection === "connecting" ? "#F2A93B" : "#6B7686",
                display: "inline-block",
              }} />
              {connection === "live" ? "Live \u2014 connected to Render backend" : connection === "connecting" ? "Connecting to backend..." : "Offline \u2014 showing demo data"}
            </div>
          </div>
        </div>
        <div style={{ display: "flex", gap: 10 }}>
          {[["Queue", kpis.open], ["Critical", kpis.critical], ["Avg SLA risk", kpis.avgRisk + "%"], ["Negative sentiment", kpis.negPct + "%"]].map(([label, val], i) => (
            <div key={label} style={{ background: panel, border: `1px solid ${border}`, borderRadius: 10, padding: "8px 14px", minWidth: 90, textAlign: "center" }}>
              <div style={{ fontSize: 10, color: muted, textTransform: "uppercase", letterSpacing: 0.5 }}>{label}</div>
              <div style={{ fontSize: 18, fontWeight: 700, fontFamily: "'Space Grotesk', sans-serif", color: i === 1 ? PRIORITY_COLOR.CRITICAL : i === 3 ? PRIORITY_COLOR.HIGH : accent }}>{val}</div>
            </div>
          ))}
        </div>
      </div>

      {/* MAIN GRID: composer + trace | ticket queue */}
      <div style={{ display: "grid", gridTemplateColumns: "360px 1fr", gap: 16, marginBottom: 20 }}>
        {/* COMPOSER */}
        <div style={{ background: panel, border: `1px solid ${border}`, borderRadius: 12, padding: 16 }}>
          <div style={{ fontSize: 13, fontWeight: 600, marginBottom: 10, display: "flex", alignItems: "center", gap: 6 }}>
            <Send size={14} color={accent} /> New ticket
          </div>
          <input
            value={composerCustomer}
            onChange={(e) => setComposerCustomer(e.target.value)}
            placeholder="Customer name"
            style={{ width: "100%", background: panel2, border: `1px solid ${border}`, borderRadius: 8, padding: "8px 10px", color: text, fontSize: 13, marginBottom: 8, outline: "none" }}
          />
          <textarea
            value={composerText}
            onChange={(e) => setComposerText(e.target.value)}
            placeholder="Money has been deducted from my account but my order is still showing cancelled..."
            rows={4}
            style={{ width: "100%", background: panel2, border: `1px solid ${border}`, borderRadius: 8, padding: "8px 10px", color: text, fontSize: 13, resize: "vertical", outline: "none", fontFamily: "inherit" }}
          />

          {trace && (
            <div style={{ marginTop: 12, borderTop: `1px solid ${border}`, paddingTop: 12 }}>
              <div style={{ fontSize: 11, color: muted, textTransform: "uppercase", letterSpacing: 0.5, marginBottom: 8, display: "flex", alignItems: "center", gap: 5 }}>
                <Sparkles size={12} color={violet} /> Classification trace
              </div>
              {Object.entries(trace.scores).sort((a, b) => b[1] - a[1]).slice(0, 5).map(([cat, score]) => {
                const max = Math.max(1, ...Object.values(trace.scores));
                return (
                  <div key={cat} style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 4 }}>
                    <div style={{ width: 72, fontSize: 11, color: cat === trace.category ? text : muted }}>{cat}</div>
                    <div style={{ flex: 1, height: 6, background: panel2, borderRadius: 3, overflow: "hidden" }}>
                      <div style={{ width: `${(score / max) * 100}%`, height: "100%", background: cat === trace.category ? CATEGORY_COLOR[cat] : "#2A3340", transition: "width 0.3s" }} />
                    </div>
                  </div>
                );
              })}
              <div style={{ display: "flex", flexWrap: "wrap", gap: 6, marginTop: 10 }}>
                <Badge color={CATEGORY_COLOR[trace.category]}>{trace.category}</Badge>
                <Badge color={PRIORITY_COLOR[trace.priority]}>{trace.priority}</Badge>
                <Badge color={SENTIMENT_COLOR[trace.sentiment.bucket]}>{trace.sentiment.bucket}</Badge>
                <Badge color="#8592A6">{trace.department}</Badge>
              </div>
              <div style={{ marginTop: 8, fontSize: 12, color: muted }}>
                SLA breach risk: <span style={{ color: trace.slaRisk >= 70 ? PRIORITY_COLOR.CRITICAL : trace.slaRisk >= 40 ? PRIORITY_COLOR.HIGH : accent, fontWeight: 600 }}>{trace.slaRisk}%</span>
              </div>
            </div>
          )}

          <button
            onClick={submitTicket}
            disabled={!trace || submitting}
            style={{
              width: "100%", marginTop: 12, padding: "9px 0", borderRadius: 8, border: "none",
              background: trace && !submitting ? accent : "#232B37", color: trace && !submitting ? "#06110F" : muted,
              fontWeight: 600, fontSize: 13, cursor: trace && !submitting ? "pointer" : "default",
            }}
          >
            {submitting ? "Sending to backend..." : connection === "live" ? "Classify & create ticket (live)" : "Classify & create ticket"}
          </button>
        </div>

        {/* TICKET QUEUE */}
        <div style={{ background: panel, border: `1px solid ${border}`, borderRadius: 12, padding: 16, display: "flex", flexDirection: "column" }}>
          <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 10, flexWrap: "wrap" }}>
            <div style={{ fontSize: 13, fontWeight: 600, display: "flex", alignItems: "center", gap: 6, marginRight: 6 }}>
              <Filter size={14} color={accent} /> Ticket queue ({filteredTickets.length})
            </div>
            <div style={{ position: "relative", flex: 1, minWidth: 140 }}>
              <Search size={13} color={muted} style={{ position: "absolute", left: 8, top: 8 }} />
              <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search tickets..."
                style={{ width: "100%", background: panel2, border: `1px solid ${border}`, borderRadius: 6, padding: "6px 8px 6px 26px", color: text, fontSize: 12, outline: "none" }} />
            </div>
            <select value={filterCategory} onChange={(e) => setFilterCategory(e.target.value)}
              style={{ background: panel2, border: `1px solid ${border}`, borderRadius: 6, padding: "6px 8px", color: text, fontSize: 12 }}>
              <option>All</option>
              {Object.keys(CATEGORY_COLOR).map((c) => <option key={c}>{c}</option>)}
            </select>
            <select value={filterPriority} onChange={(e) => setFilterPriority(e.target.value)}
              style={{ background: panel2, border: `1px solid ${border}`, borderRadius: 6, padding: "6px 8px", color: text, fontSize: 12 }}>
              <option>All</option>
              {["CRITICAL", "HIGH", "MEDIUM", "LOW"].map((p) => <option key={p}>{p}</option>)}
            </select>
          </div>

          <div className="sc-scroll" style={{ overflowY: "auto", maxHeight: 300 }}>
            <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 12 }}>
              <thead>
                <tr style={{ color: muted, textAlign: "left", position: "sticky", top: 0, background: panel }}>
                  <th style={{ padding: "6px 8px", fontWeight: 500 }}>ID</th>
                  <th style={{ padding: "6px 8px", fontWeight: 500 }}>Customer</th>
                  <th style={{ padding: "6px 8px", fontWeight: 500 }}>Category</th>
                  <th style={{ padding: "6px 8px", fontWeight: 500 }}>Priority</th>
                  <th style={{ padding: "6px 8px", fontWeight: 500 }}>SLA risk</th>
                  <th style={{ padding: "6px 8px", fontWeight: 500 }}>Status</th>
                  <th style={{ padding: "6px 8px", fontWeight: 500 }}>Agent</th>
                </tr>
              </thead>
              <tbody>
                {filteredTickets.slice(0, 60).map((t) => (
                  <tr key={t.id} className="sc-row" onClick={() => setSelectedId(t.id)}
                    style={{ borderTop: `1px solid ${border}`, background: selectedId === t.id ? "#161C26" : "transparent" }}>
                    <td style={{ padding: "7px 8px", fontFamily: "'JetBrains Mono', monospace", color: muted }}>{t.id}</td>
                    <td style={{ padding: "7px 8px" }}>{t.customer}</td>
                    <td style={{ padding: "7px 8px" }}><Badge color={CATEGORY_COLOR[t.category]}>{t.category}</Badge></td>
                    <td style={{ padding: "7px 8px" }}><Badge color={PRIORITY_COLOR[t.priority]}>{t.priority}</Badge></td>
                    <td style={{ padding: "7px 8px", color: t.slaRisk >= 70 ? PRIORITY_COLOR.CRITICAL : t.slaRisk >= 40 ? PRIORITY_COLOR.HIGH : accent, fontWeight: 600 }}>{t.slaRisk}%</td>
                    <td style={{ padding: "7px 8px", color: t.status === "Resolved" ? accent : t.status === "Reopened" ? PRIORITY_COLOR.HIGH : muted }}>{t.status}</td>
                    <td style={{ padding: "7px 8px", color: muted }}>{t.agent.split(" ")[0]}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {selected && (
            <div style={{ marginTop: 12, borderTop: `1px solid ${border}`, paddingTop: 12 }}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", flexWrap: "wrap", gap: 8 }}>
                <div style={{ fontSize: 12, color: muted, fontFamily: "'JetBrains Mono', monospace" }}>{selected.id} &middot; {selected.customer}</div>
                <div style={{ display: "flex", gap: 6 }}>
                  <Badge color={CATEGORY_COLOR[selected.category]}>{selected.category}</Badge>
                  <Badge color={SENTIMENT_COLOR[selected.sentiment]}>{selected.sentiment}</Badge>
                  <Badge color={PRIORITY_COLOR[selected.priority]}>{selected.priority}</Badge>
                </div>
              </div>
              <div style={{ fontSize: 13, margin: "8px 0", color: text }}>{selected.text}</div>

              <div style={{ display: "flex", gap: 8, marginBottom: 10, flexWrap: "wrap" }}>
                <div>
                  <div style={{ fontSize: 10, color: muted, textTransform: "uppercase", marginBottom: 3 }}>Status</div>
                  <select
                    value={selected.status}
                    onChange={(e) => updateTicket({ status: e.target.value })}
                    disabled={updating}
                    style={{ background: panel2, border: `1px solid ${border}`, borderRadius: 6, padding: "5px 8px", color: text, fontSize: 12 }}
                  >
                    {["Open", "In Progress", "Resolved", "Reopened"].map((s) => <option key={s} value={s}>{s}</option>)}
                  </select>
                </div>
                <div>
                  <div style={{ fontSize: 10, color: muted, textTransform: "uppercase", marginBottom: 3 }}>Agent</div>
                  <select
                    value={selected.agent}
                    onChange={(e) => updateTicket({ agent: e.target.value })}
                    disabled={updating}
                    style={{ background: panel2, border: `1px solid ${border}`, borderRadius: 6, padding: "5px 8px", color: text, fontSize: 12 }}
                  >
                    {AGENTS.map((a) => <option key={a} value={a}>{a}</option>)}
                  </select>
                </div>
                {selected.status === "Resolved" && (
                  <div>
                    <div style={{ fontSize: 10, color: muted, textTransform: "uppercase", marginBottom: 3 }}>CSAT</div>
                    <select
                      value={selected.csat || ""}
                      onChange={(e) => updateTicket({ csat: Number(e.target.value) })}
                      disabled={updating}
                      style={{ background: panel2, border: `1px solid ${border}`, borderRadius: 6, padding: "5px 8px", color: text, fontSize: 12 }}
                    >
                      <option value="" disabled>Rate</option>
                      {[1, 2, 3, 4, 5].map((n) => <option key={n} value={n}>{n} / 5</option>)}
                    </select>
                  </div>
                )}
              </div>

              <div style={{ fontSize: 11, color: muted, marginBottom: 4, textTransform: "uppercase", letterSpacing: 0.5 }}>AI suggested response</div>
              <textarea value={responseDraft} onChange={(e) => setResponseDraft(e.target.value)} rows={3}
                style={{ width: "100%", background: panel2, border: `1px solid ${border}`, borderRadius: 8, padding: 8, color: text, fontSize: 12, resize: "vertical", fontFamily: "inherit" }} />
              <div style={{ display: "flex", gap: 8, marginTop: 6 }}>
                <button
                  onClick={() => updateTicket({ suggested_response: responseDraft })}
                  disabled={updating || responseDraft === selected.response}
                  style={{
                    padding: "6px 12px", borderRadius: 6, border: `1px solid ${border}`, fontSize: 12, fontWeight: 600,
                    background: responseDraft !== selected.response ? accent : "transparent",
                    color: responseDraft !== selected.response ? "#06110F" : muted,
                    cursor: responseDraft !== selected.response ? "pointer" : "default",
                  }}
                >
                  {updating ? "Saving..." : "Save reply"}
                </button>
                {selected.status !== "Resolved" && (
                  <button
                    onClick={() => updateTicket({ status: "Resolved" })}
                    disabled={updating}
                    style={{ padding: "6px 12px", borderRadius: 6, border: `1px solid ${accent}66`, background: "transparent", color: accent, fontSize: 12, fontWeight: 600, cursor: "pointer", display: "flex", alignItems: "center", gap: 5 }}
                  >
                    <CheckCircle2 size={13} /> Mark resolved
                  </button>
                )}
                {selected.status === "Resolved" && (
                  <button
                    onClick={() => updateTicket({ status: "Reopened" })}
                    disabled={updating}
                    style={{ padding: "6px 12px", borderRadius: 6, border: `1px solid ${PRIORITY_COLOR.HIGH}66`, background: "transparent", color: PRIORITY_COLOR.HIGH, fontSize: 12, fontWeight: 600, cursor: "pointer", display: "flex", alignItems: "center", gap: 5 }}
                  >
                    <RotateCcw size={13} /> Reopen
                  </button>
                )}
              </div>
            </div>
          )}
        </div>
      </div>

      {/* DASHBOARD CHARTS */}
      <div style={{ display: "grid", gridTemplateColumns: "1.3fr 1fr 1fr", gap: 16, marginBottom: 20 }}>
        <div style={{ background: panel, border: `1px solid ${border}`, borderRadius: 12, padding: 16 }}>
          <div style={{ fontSize: 13, fontWeight: 600, marginBottom: 8, display: "flex", alignItems: "center", gap: 6 }}>
            <TrendingUp size={14} color={accent} /> 14-day volume &middot; Payment overlay
          </div>
          <ResponsiveContainer width="100%" height={190}>
            <LineChart data={dailyVolume}>
              <CartesianGrid stroke="#1E2530" strokeDasharray="3 3" vertical={false} />
              <XAxis dataKey="date" tick={{ fill: muted, fontSize: 10 }} axisLine={{ stroke: border }} tickLine={false} />
              <YAxis tick={{ fill: muted, fontSize: 10 }} axisLine={{ stroke: border }} tickLine={false} width={24} />
              <Tooltip contentStyle={{ background: panel2, border: `1px solid ${border}`, borderRadius: 8, fontSize: 12 }} labelStyle={{ color: text }} />
              <Line type="monotone" dataKey="total" stroke={accent} strokeWidth={2} dot={false} name="All tickets" />
              <Line type="monotone" dataKey="payment" stroke={violet} strokeWidth={2} dot={false} name="Payment" />
            </LineChart>
          </ResponsiveContainer>
        </div>

        <div style={{ background: panel, border: `1px solid ${border}`, borderRadius: 12, padding: 16 }}>
          <div style={{ fontSize: 13, fontWeight: 600, marginBottom: 8 }}>Category distribution</div>
          <ResponsiveContainer width="100%" height={190}>
            <PieChart>
              <Pie data={categoryDist} dataKey="value" nameKey="name" innerRadius={40} outerRadius={70} paddingAngle={2}>
                {categoryDist.map((d) => <Cell key={d.name} fill={CATEGORY_COLOR[d.name]} />)}
              </Pie>
              <Tooltip contentStyle={{ background: panel2, border: `1px solid ${border}`, borderRadius: 8, fontSize: 12 }} />
            </PieChart>
          </ResponsiveContainer>
        </div>

        <div style={{ background: panel, border: `1px solid ${border}`, borderRadius: 12, padding: 16 }}>
          <div style={{ fontSize: 13, fontWeight: 600, marginBottom: 8 }}>Priority breakdown</div>
          <ResponsiveContainer width="100%" height={190}>
            <BarChart data={priorityDist}>
              <CartesianGrid stroke="#1E2530" strokeDasharray="3 3" vertical={false} />
              <XAxis dataKey="name" tick={{ fill: muted, fontSize: 10 }} axisLine={{ stroke: border }} tickLine={false} />
              <YAxis tick={{ fill: muted, fontSize: 10 }} axisLine={{ stroke: border }} tickLine={false} width={24} />
              <Tooltip contentStyle={{ background: panel2, border: `1px solid ${border}`, borderRadius: 8, fontSize: 12 }} />
              <Bar dataKey="value" radius={[4, 4, 0, 0]}>
                {priorityDist.map((d) => <Cell key={d.name} fill={PRIORITY_COLOR[d.name]} />)}
              </Bar>
            </BarChart>
          </ResponsiveContainer>
        </div>
      </div>

      {/* AGENT PERFORMANCE */}
      <div style={{ background: panel, border: `1px solid ${border}`, borderRadius: 12, padding: 16, marginBottom: 20 }}>
        <div style={{ fontSize: 13, fontWeight: 600, marginBottom: 10, display: "flex", alignItems: "center", gap: 6 }}>
          <Users size={14} color={accent} /> Agent performance
        </div>
        <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 12 }}>
          <thead>
            <tr style={{ color: muted, textAlign: "left" }}>
              <th style={{ padding: "6px 8px", fontWeight: 500 }}>Agent</th>
              <th style={{ padding: "6px 8px", fontWeight: 500 }}>Solved</th>
              <th style={{ padding: "6px 8px", fontWeight: 500 }}>Avg resolution (hrs)</th>
              <th style={{ padding: "6px 8px", fontWeight: 500 }}>First response (min)</th>
              <th style={{ padding: "6px 8px", fontWeight: 500 }}>CSAT</th>
              <th style={{ padding: "6px 8px", fontWeight: 500 }}>Reopen rate</th>
            </tr>
          </thead>
          <tbody>
            {agentStats.map((a) => (
              <tr key={a.name} style={{ borderTop: `1px solid ${border}` }}>
                <td style={{ padding: "7px 8px" }}>{a.name}</td>
                <td style={{ padding: "7px 8px" }}>{a.solved}</td>
                <td style={{ padding: "7px 8px" }}>{a.avgRes}</td>
                <td style={{ padding: "7px 8px" }}>{a.avgFR}</td>
                <td style={{ padding: "7px 8px", color: a.csat !== "\u2014" && a.csat >= 4 ? accent : PRIORITY_COLOR.HIGH }}>{a.csat}</td>
                <td style={{ padding: "7px 8px", color: a.reopenRate > 15 ? PRIORITY_COLOR.CRITICAL : muted }}>{a.reopenRate}%</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* ASK YOUR DASHBOARD */}
      <div style={{ background: `linear-gradient(180deg, ${panel}, ${panel2})`, border: `1px solid ${violet}55`, borderRadius: 12, padding: 16 }}>
        <div style={{ fontSize: 13, fontWeight: 600, marginBottom: 10, display: "flex", alignItems: "center", gap: 6 }}>
          <Terminal size={14} color={violet} /> Ask your dashboard
        </div>
        <div style={{ display: "flex", gap: 8 }}>
          <input
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && askDashboard()}
            placeholder='Why did unresolved tickets increase this week?'
            style={{ flex: 1, background: panel2, border: `1px solid ${border}`, borderRadius: 8, padding: "9px 12px", color: text, fontSize: 13, fontFamily: "'JetBrains Mono', monospace", outline: "none" }}
          />
          <button onClick={askDashboard} style={{ padding: "0 16px", borderRadius: 8, border: "none", background: violet, color: "#12081F", fontWeight: 600, fontSize: 13, cursor: "pointer" }}>Ask</button>
        </div>
        <div style={{ display: "flex", gap: 6, marginTop: 8, flexWrap: "wrap" }}>
          {["Why did unresolved tickets increase this week?", "How's sentiment trending?", "Which tickets are at SLA risk?", "How are agents performing?"].map((s) => (
            <button key={s} onClick={() => { setQuestion(s); }} style={{ fontSize: 11, background: "transparent", border: `1px solid ${border}`, color: muted, borderRadius: 6, padding: "4px 8px", cursor: "pointer" }}>{s}</button>
          ))}
        </div>
        {insightLoading && <div style={{ marginTop: 12, fontSize: 12, color: muted }}>Analyzing ticket data...</div>}
        {insight && !insightLoading && (
          <div style={{ marginTop: 12, background: panel2, border: `1px solid ${border}`, borderRadius: 8, padding: 12 }}>
            <div style={{ fontSize: 11, color: muted, marginBottom: 6 }}>"{insight.q}"</div>
            <div style={{ fontSize: 13, lineHeight: 1.6, color: text }}>{insight.a}</div>
          </div>
        )}
      </div>
    </div>
  );
}
