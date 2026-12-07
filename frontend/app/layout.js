import "./globals.css";
import Providers from "./providers";

// No title here: lib/documentTitle renders it per page ("<page> · PM Workbench"). A metadata
// title would be written over it by Next.js after every navigation.
export const metadata = {
  description: "Macro Dashboard · Portfolio Management · Track Record",
};

export default function RootLayout({ children }) {
  return (
    <html lang="en">
      <body>
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
