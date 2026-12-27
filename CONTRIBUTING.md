# Contributing

Thanks for your interest. Problems and ideas are very welcome as issues.

Kiyoku doesn't take code from others for now, so please don't open a pull request. You're free to change your own copy, as the [licence](LICENSE) describes.

## If you change your own copy

A few things keep Kiyoku easy to work on.

- **No build step.** The app in `public/` is plain HTML, CSS and JavaScript, loaded as ordinary scripts. Please keep it that way.
- **Few dependencies.** Add one only when the alternative is a lot of fragile code.
- **Accessible by default.** Use real buttons, labels and headings. Everything works from the keyboard, focus is always visible, and colour is never the only signal.
- **Your files are sacred.** Nothing may change, move or delete a user's original images.

## Test your changes

```sh
npm test
npm run test:browser
```

Both should pass. `test:browser` needs Chromium once: `npx playwright install chromium`.

## Reporting a problem

Open an issue with what you did, what you expected, and what happened instead. Include your operating system and Node version. Please do not attach images you would not want to be public.
