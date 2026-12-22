"use client";

import Link from "next/link";
import { Show, SignInButton, UserButton } from "@clerk/nextjs";

export function Header() {
  return (
    <header className="header">
      <div className="header-inner">
        <Link href="/" className="logo" aria-label="LendLoop home">
          <span className="logo-mark" aria-hidden>
            <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round">
              <path d="M7 7a5 5 0 1 0 0 10h3" />
              <path d="M17 17a5 5 0 1 0 0-10h-3" />
            </svg>
          </span>
          <span className="logo-text">
            Lend<span>Loop</span>
          </span>
        </Link>
        <nav>
          <Show when="signed-out">
            <SignInButton mode="modal" forceRedirectUrl="/dashboard">
              <button className="btn btn-primary">Sign in</button>
            </SignInButton>
          </Show>
          <Show when="signed-in">
            <Link href="/dashboard" className="btn">
              Dashboard
            </Link>
            <UserButton />
          </Show>
        </nav>
      </div>
    </header>
  );
}
