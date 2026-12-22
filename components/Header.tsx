"use client";

import Link from "next/link";
import { Show, SignInButton, UserButton } from "@clerk/nextjs";

export function Header() {
  return (
    <header className="header">
      <Link href="/" className="logo">
        Lend<span>Loop</span>
      </Link>
      <nav>
        <Show when="signed-out">
          <SignInButton mode="modal">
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
    </header>
  );
}
