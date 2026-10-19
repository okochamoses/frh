import AdminShell from "@/components/admin/AdminShell";

/*
 * The admin dashboard installs as its own app, separate from the salon site:
 * its manifest and service worker live under /admin/ and are scoped there, so
 * "Add to Home Screen" on any admin page installs the dashboard and nothing on
 * the public site changes. iOS ignores the manifest's icons and reads the
 * apple-touch-icon instead.
 */
export const metadata = {
  title: "Flourish Roots Admin",
  manifest: "/admin/manifest.webmanifest",
  appleWebApp: {
    capable: true,
    title: "FRH Admin",
    statusBarStyle: "default",
  },
  icons: {
    apple: "/admin/icons/apple-touch-icon.png",
  },
};

// `viewportFit: cover` lets the installed app draw under the notch and home
// indicator; AdminShell pads its header and tab bar by the safe-area insets.
export const viewport = {
  themeColor: "#ffffff",
  viewportFit: "cover",
};

export default function AdminLayout({ children }) {
  return <AdminShell>{children}</AdminShell>;
}
