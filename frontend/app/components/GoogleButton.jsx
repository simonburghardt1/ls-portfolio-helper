"use client";

import Script from "next/script";
import { useEffect, useRef, useState } from "react";

const CLIENT_ID = process.env.NEXT_PUBLIC_GOOGLE_CLIENT_ID;

/** True when Google sign-in is configured; pages show the button (and its divider) only then. */
export const GOOGLE_SIGN_IN = Boolean(CLIENT_ID);

/**
 * Google's own "Sign in with Google" button (Google Identity Services). Clicking it opens
 * Google's popup; the signed ID token it returns goes to onCredential, which hands it to
 * POST /api/auth/google. Renders nothing while NEXT_PUBLIC_GOOGLE_CLIENT_ID isn't set.
 *
 * Props:
 *   text:         "signin_with" (Sign in with Google) | "signup_with" (Sign up with Google)
 *   onCredential: (idToken) => void
 */
export default function GoogleButton({ text = "signin_with", onCredential }) {
  const boxRef = useRef(null);
  const callbackRef = useRef(onCredential);
  const [ready, setReady] = useState(false);

  useEffect(() => { callbackRef.current = onCredential; }, [onCredential]);

  useEffect(() => {
    if (!ready || !boxRef.current || !CLIENT_ID) return;
    window.google.accounts.id.initialize({
      client_id: CLIENT_ID,
      callback: (response) => callbackRef.current?.(response.credential),
    });
    window.google.accounts.id.renderButton(boxRef.current, {
      theme: "filled_black", size: "large", shape: "rectangular", text,
      locale: "en", // the app is English; Google would follow the browser language otherwise
      width: Math.min(400, boxRef.current.offsetWidth), // Google's maximum is 400px
    });
  }, [ready, text]);

  if (!CLIENT_ID) return null;
  return (
    <>
      {/* onReady also fires when the script is already loaded from an earlier page */}
      <Script src="https://accounts.google.com/gsi/client?hl=en" strategy="afterInteractive" onReady={() => setReady(true)} />
      <div ref={boxRef} style={{ width: "100%", minHeight: 40, display: "flex", justifyContent: "center" }} />
    </>
  );
}
