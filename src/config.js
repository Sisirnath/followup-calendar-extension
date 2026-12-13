// Google OAuth client – type "Web application" in Google Cloud Console.
// Its "Authorized redirect URI" must be this extension's redirect URL:
//   https://<extension-id>.chromiumapp.org/
// (shown in FollowUp → Settings). This sign-in works in both Chrome and Microsoft Edge.
export const GOOGLE_CLIENT_ID = "536236600895-vbvadb0ad0qflctatooo48liics56ish.apps.googleusercontent.com";

export const GOOGLE_SCOPES = [
  "https://www.googleapis.com/auth/calendar.events.readonly",
  "https://www.googleapis.com/auth/calendar.app.created",
];
