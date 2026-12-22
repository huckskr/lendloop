"use client";

import Link from "next/link";
import { Show, SignInButton } from "@clerk/nextjs";
import { useQuery } from "convex/react";
import { api } from "@/convex/_generated/api";
import { Header } from "@/components/Header";
import { CATEGORY_LABELS } from "@/lib/labels";

export default function Home() {
  const tools = useQuery(api.tools.listPublic);

  return (
    <>
      <Header />
      <main className="container">
        <section className="hero">
          <h1>Borrow what you need. Lend what you don&apos;t.</h1>
          <p className="muted">LendLoop helps neighbours share tools instead of buying them twice.</p>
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
        </section>

        <section>
          <h2>Available now</h2>
          {tools === undefined ? (
            <p className="muted">Loading…</p>
          ) : tools.length === 0 ? (
            <p className="muted">Nothing listed yet. Be the first to lend something.</p>
          ) : (
            <ul className="grid">
              {tools.map((t) => (
                <li key={t._id} className="card">
                  <strong>{t.name}</strong>
                  <span className="tag">{CATEGORY_LABELS[t.category]}</span>
                </li>
              ))}
            </ul>
          )}
        </section>
      </main>
    </>
  );
}
