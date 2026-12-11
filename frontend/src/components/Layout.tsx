import { NavLink, Outlet, useNavigate } from "react-router-dom";
import {
  Bell,
  ClipboardList,
  FileText,
  FolderLock,
  Landmark,
  LogOut,
  Shield,
} from "lucide-react";
import { useAuth } from "../context/AuthContext";
import { LanguageSwitcher, useI18n } from "../i18n";
import type { TranslationKey } from "../i18n/translations/en";
import { GuidanceChatDrawer } from "./GuidanceChatDrawer";
import { VetoBanner } from "./VetoBanner";

const OWNER_NAV: { to: string; labelKey: TranslationKey; icon: typeof Landmark }[] = [
  { to: "/owner/estate", labelKey: "nav.myAssets", icon: Landmark },
  { to: "/owner/documents", labelKey: "nav.documentsAndImports", icon: FolderLock },
  { to: "/owner/alerts", labelKey: "nav.assetRelease", icon: Bell },
  { to: "/owner/privacy", labelKey: "nav.privacyAndActivity", icon: Shield },
];

const CLAIMANT_NAV: { to: string; labelKey: TranslationKey; icon: typeof ClipboardList }[] = [
  { to: "/claimant/assets", labelKey: "nav.myClaims", icon: ClipboardList },
  { to: "/claimant/documents", labelKey: "nav.releasedDocuments", icon: FolderLock },
  { to: "/claimant/release-requests", labelKey: "nav.fileReleaseRequest", icon: FileText },
  { to: "/claimant/privacy", labelKey: "nav.privacyAndActivity", icon: Shield },
];

export function Layout() {
  const { user, logout } = useAuth();
  const { t } = useI18n();
  const navigate = useNavigate();

  if (!user) return null;

  const navItems = user.role === "OWNER" ? OWNER_NAV : CLAIMANT_NAV;

  const handleLogout = async () => {
    await logout();
    navigate("/login");
  };

  return (
    <div className="min-h-screen flex flex-col bg-white text-[#09090B]">
      {user.role === "OWNER" && <VetoBanner />}

      <div className="flex flex-1">
        <aside className="w-64 shrink-0 border-r border-[#E4E4E7] bg-[#F8F8F9] flex flex-col justify-between">
          <div>
            <div className="px-6 py-5 border-b border-[#E4E4E7]">
              <div className="font-mono text-xs uppercase tracking-[0.2em] text-[#71717A]">
                {user.role === "OWNER" ? t("nav.ownerPortal") : t("nav.claimantPortal")}
              </div>
              <div className="mt-1 text-lg font-semibold tracking-tight text-[#09090B]">
                LegacyLedger
              </div>
            </div>

            <nav className="p-3 space-y-1">
              {navItems.map(({ to, labelKey, icon: Icon }) => (
                <NavLink
                  key={to}
                  to={to}
                  className={({ isActive }) =>
                    `flex items-center gap-3 px-3 py-2 text-sm transition-colors ${
                      isActive
                        ? "bg-[#09090B] text-white font-medium"
                        : "text-[#52525B] hover:bg-[#E4E4E7]/60 hover:text-[#09090B]"
                    }`
                  }
                >
                  <Icon className="h-4 w-4 shrink-0 stroke-[1.5]" />
                  <span>{t(labelKey)}</span>
                </NavLink>
              ))}
            </nav>
          </div>

          <div className="p-4 border-t border-[#E4E4E7] space-y-3">
            <LanguageSwitcher />
            <div className="pt-2 border-t border-[#E4E4E7]">
              <div className="text-sm font-medium text-[#09090B]">{user.display_name}</div>
              <div className="font-mono text-[11px] text-[#71717A]">@{user.username}</div>
            </div>
            <button onClick={handleLogout} className="btn-secondary w-full">
              <LogOut className="h-3.5 w-3.5" />
              {t("nav.signOut")}
            </button>
          </div>
        </aside>

        <main className="flex-1 min-w-0 bg-white">
          <div className="max-w-6xl mx-auto px-8 py-8">
            <Outlet />
          </div>
        </main>
      </div>

      <GuidanceChatDrawer />
    </div>
  );
}
