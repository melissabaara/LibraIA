"use client";

import { BookOpen } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";

import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
} from "@/components/ui/sidebar";
import { NAV_GROUPS } from "@/config/navigation";
import { PRODUCT } from "@/config/product";

/** The main sidebar: product on top, then the groups of `config/navigation.ts`. */
export function AppSidebar() {
  const pathname = usePathname();
  const isActive = (href: string) => pathname === href || pathname.startsWith(`${href}/`);

  return (
    <Sidebar collapsible="icon" variant="inset">
      <SidebarHeader className="border-b border-sidebar-border px-3 py-4">
        <Link
          href="/library"
          className="flex items-center gap-3 rounded-2xl px-1 py-1.5 transition-colors hover:bg-sidebar-accent/60"
        >
          <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-indigo-600 to-violet-600 text-white shadow-md shadow-indigo-600/25">
            <BookOpen className="size-5" />
          </span>
          <span className="min-w-0 flex-1 group-data-[collapsible=icon]:hidden">
            <span className="block truncate font-serif text-lg font-bold leading-tight text-slate-900 dark:text-slate-100">
              {PRODUCT.name}
            </span>
            <span className="block truncate text-[10px] font-semibold uppercase tracking-[0.18em] text-indigo-500/80 dark:text-indigo-300/80">
              Reading companion
            </span>
          </span>
        </Link>
      </SidebarHeader>

      <SidebarContent>
        {NAV_GROUPS.map((group) => (
          <SidebarGroup key={group.label}>
            <SidebarGroupLabel className="text-[10px] font-bold uppercase tracking-[0.18em] text-slate-400 dark:text-slate-500">
              {group.label}
            </SidebarGroupLabel>
            <SidebarGroupContent>
              <SidebarMenu>
                {group.items.map((item) => {
                  const Icon = item.icon;
                  return (
                    <SidebarMenuItem key={item.href}>
                      <SidebarMenuButton
                        asChild
                        isActive={isActive(item.href)}
                        tooltip={item.label}
                        className="rounded-xl px-3 py-2.5 font-medium text-slate-600 transition-all hover:bg-indigo-50 hover:text-indigo-700 data-[active=true]:bg-indigo-50 data-[active=true]:font-semibold data-[active=true]:text-indigo-700 data-[active=true]:shadow-sm dark:text-slate-300 dark:hover:bg-indigo-500/10 dark:hover:text-indigo-200 dark:data-[active=true]:bg-indigo-500/15 dark:data-[active=true]:text-indigo-200"
                      >
                        <Link href={item.href}>
                          <Icon className="text-slate-400 group-data-[active=true]/menu-button:text-indigo-600 dark:text-slate-500 dark:group-data-[active=true]/menu-button:text-indigo-300" />
                          <span>{item.label}</span>
                        </Link>
                      </SidebarMenuButton>
                    </SidebarMenuItem>
                  );
                })}
              </SidebarMenu>
            </SidebarGroupContent>
          </SidebarGroup>
        ))}
      </SidebarContent>

      <SidebarFooter className="p-3 group-data-[collapsible=icon]:hidden">
        <div className="relative overflow-hidden rounded-2xl border border-indigo-100 bg-gradient-to-br from-indigo-50 via-white to-violet-50 p-4 dark:border-indigo-500/20 dark:from-indigo-500/10 dark:via-slate-900 dark:to-violet-500/10">
          <BookOpen className="size-4 text-indigo-500 dark:text-indigo-300" />
          <p className="mt-2 font-serif text-sm font-semibold leading-snug text-slate-800 dark:text-slate-100">
            “A reader lives a thousand lives.”
          </p>
          <p className="mt-1 text-[11px] leading-relaxed text-slate-500 dark:text-slate-400">
            Ask {PRODUCT.assistantName} to find your next one.
          </p>
        </div>
      </SidebarFooter>
    </Sidebar>
  );
}
