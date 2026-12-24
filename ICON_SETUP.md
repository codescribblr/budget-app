# Jarback branding

The Pantry Jar wordmark and standalone mark have light and dark versions in `public/brand`. The shared `BrandLogo` component follows the active app theme. The forest tile is the home-screen and notification icon in both modes. The notification badge uses a transparent background.

The app publishes the install name and icons at `/manifest.json`. Keep that URL, the site origin, and the start URL stable for existing installs. Give replacement icon artwork a new filename in the manifest and Apple touch metadata. Older icon paths in `public/` serve the current artwork for clients that still request them.

The 16px and 32px favicons use small-size artwork. The page also declares the 192px tile as an icon because Google asks for more than 48px in search results. The 180px Apple and 192px/512px Android icons use square tiles so the phone can apply its own mask. The scalable home-screen artwork is `public/brand/jarback-app.svg`.

Chrome on Android can update an installed WebAPK after the app is opened. The browser controls timing and may ask the user to accept a name or icon change. On iOS an existing Home Screen item can keep its original name and icon until added again.
