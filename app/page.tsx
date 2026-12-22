"use client";

import Link from "next/link";
import { Show, SignInButton } from "@clerk/nextjs";
import { useQuery } from "convex/react";
import { api } from "@/convex/_generated/api";
import { Header } from "@/components/Header";
import { CATEGORY_LABELS } from "@/lib/labels";

const STEPS = [
  { n: "1", title: "List what you own", text: "Add a drill, a tent or a stand mixer in under a minute." },
  { n: "2", title: "Request a date range", text: "Neighbours ask for the days they need. You approve or decline." },
  { n: "3", title: "Return on time", text: "Automatic notifications and overdue reminders keep loans moving." },
];

export default function Home() {
  const tools = useQuery(api.tools.listPublic);

  return (
    <>
      <Header />
      <main>
        <section className="hero">
          <div className="container hero-inner">
            <p className="eyebrow">Neighbourhood tool library</p>
            <h1>
              Borrow what you need.
              <br />
              <span className="accent">Lend what you don&apos;t.</span>
            </h1>
            <p className="lead">
              LendLoop helps neighbours share tools instead of buying them twice. List what sits in your garage, borrow
              what you need for the weekend.
            </p>
            <Show when="signed-out">
              <SignInButton mode="modal" forceRedirectUrl="/dashboard">
                <button className="btn btn-primary btn-lg">Sign in to lend or borrow</button>
              </SignInButton>
            </Show>
            <Show when="signed-in">
              <Link href="/dashboard" className="btn btn-primary btn-lg">
                Go to your dashboard
              </Link>
            </Show>
          </div>
        </section>

        <section className="container steps">
          {STEPS.map((s) => (
            <div key={s.n} className="step">
              <span className="step-n">{s.n}</span>
              <div>
                <strong>{s.title}</strong>
                <p className="muted small">{s.text}</p>
              </div>
            </div>
          ))}
        </section>

        <section className="container">
          <div className="section-head">
            <h2>Available now</h2>
            {tools && tools.length > 0 && <span className="muted small">{tools.length} {tools.length === 1 ? "tool" : "tools"}</span>}
          </div>
          {tools === undefined ? (
            <ul className="grid">
              {[0, 1, 2].map((i) => (
                <li key={i} className="card skeleton" />
              ))}
            </ul>
          ) : tools.length === 0 ? (
            <div className="empty">
              <strong>Nothing listed yet</strong>
              <p className="muted small">Be the first to lend something to your neighbours.</p>
            </div>
          ) : (
            <ul className="grid">
              {tools.map((t) => (
                <li key={t._id} className="card tool-card">
                  <span className={`cat-dot cat-${t.category}`} aria-hidden />
                  <strong>{t.name}</strong>
                  <span className={`tag cat-tag-${t.category}`}>{CATEGORY_LABELS[t.category]}</span>
                </li>
              ))}
            </ul>
          )}
        </section>
      </main>
      <footer className="footer container muted small">
        LendLoop is a demo project. Owner details are only visible to signed-in neighbours.
      </footer>
    </>
  );
}
