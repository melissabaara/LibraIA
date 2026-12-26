"use client";

import { BookOpen, ChevronDown, LogOut } from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";

import { GlobalSearch } from "@/components/global-search";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { ModeToggle } from "@/components/ui/modeToggle";
import { SidebarTrigger } from "@/components/ui/sidebar";
import { PRODUCT } from "@/config/product";
import { apiJson } from "@/lib/api-fetch";
import { clearSessionMark } from "@/lib/session-client";

type Me = { display_name: string; email: string | null };

const initials = (name: string) =>
  name
    .split(" ")
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase())
    .join("");

/** The top bar: sidebar toggle, product, the global search in the middle, theme and user menu. */
export function Header() {
  const [me, setMe] = useState<Me | null>(null);
  const [signingOut, setSigningOut] = useState(false);

  useEffect(() => {
    void apiJson<Me>("/api/auth/me").then((result) => result.ok && setMe(result.data));
  }, []);

  async function signOut() {
    if (signingOut) return;
    setSigningOut(true);
    await fetch("/api/auth/logout", { method: "POST", cache: "no-store" }).catch(() => null);
    clearSessionMark();
    window.location.assign("/login");
  }

  const name = me?.display_name ?? "Account";

  return (
    <header className="sticky top-0 z-40 w-full shrink-0 border-b border-slate-200/80 bg-white/85 backdrop-blur-xl supports-backdrop-filter:bg-white/70 dark:border-slate-800 dark:bg-slate-950/85 dark:supports-backdrop-filter:bg-slate-950/70">
      <div className="mx-auto flex w-full max-w-screen-2xl flex-col gap-3 px-3 py-3 sm:px-4 lg:px-6">
        <div className="flex items-center gap-3">
          <SidebarTrigger className="rounded-xl" />
          <Link
            href="/library"
            className="hidden items-center gap-1.5 rounded-lg px-2 py-1 font-serif text-base font-bold tracking-tight text-slate-900 hover:opacity-80 lg:flex dark:text-slate-100"
          >
            <BookOpen className="size-4 text-indigo-600 dark:text-indigo-300" />
            {PRODUCT.name}
          </Link>

          <div className="hidden min-w-0 flex-1 items-center justify-center px-4 md:flex">
            <div className="w-full max-w-2xl">
              <GlobalSearch />
            </div>
          </div>

          <div className="ml-auto flex items-center gap-1.5 sm:gap-2">
            <ModeToggle />
            <DropdownMenu modal={false}>
              <DropdownMenuTrigger asChild>
                <Button variant="ghost" className="gap-0 rounded-full p-1 hover:bg-muted/50 sm:gap-2 sm:px-2.5 sm:pr-3">
                  <Avatar className="size-8 shrink-0">
                    <AvatarFallback className="bg-indigo-100 text-xs font-bold text-indigo-700 dark:bg-indigo-500/20 dark:text-indigo-200">
                      {initials(name)}
                    </AvatarFallback>
                  </Avatar>
                  <span className="hidden max-w-32 truncate text-sm font-semibold sm:block">{name}</span>
                  <ChevronDown className="hidden size-4 text-muted-foreground sm:block" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-64 rounded-2xl p-2 shadow-xl shadow-black/5">
                <DropdownMenuLabel className="px-3 py-2">
                  <p className="truncate text-sm font-semibold">{name}</p>
                  <p className="truncate text-xs font-normal text-muted-foreground">{me?.email ?? ""}</p>
                </DropdownMenuLabel>
                <DropdownMenuSeparator />
                <DropdownMenuItem
                  onClick={signOut}
                  disabled={signingOut}
                  className="cursor-pointer rounded-xl px-3 py-2.5 text-destructive focus:bg-destructive/10 focus:text-destructive"
                >
                  <LogOut className="size-4" />
                  {signingOut ? "Signing out…" : "Sign out"}
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </div>

        <div className="md:hidden">
          <GlobalSearch />
        </div>
      </div>
    </header>
  );
}
