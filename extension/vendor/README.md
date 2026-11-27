# ICAL.js

`ical.js` is the ESM distribution `package/dist/ical.js` from ICAL.js **2.2.1**,
released at Git commit `277d52c8db379f133a88957793e03997a65307f4`.
The extension bundles the parser under the Mozilla Public License 2.0, with the original
license in `ical.LICENSE`. It has no runtime dependencies.

The npm archive’s SHA-512 integrity is
`sha512-yK/UlPbEs316igb/tjRgbFA8ZV75rCsBJp/hWOatpyaPNlgw0dGDmU+FoicOcwX4xXkeXOkYiOmCqNPFpNPkQg==`.
The release tag contains corresponding library source.
[npm archive](https://registry.npmjs.org/ical.js/-/ical.js-2.2.1.tgz)
[upstream source](https://github.com/kewisch/ical.js/tree/v2.2.1)

The local patch adds `withRecurrenceBudget` and `checkRecurrenceWork` at the end of the
bundle. The patch calls the budget check in `Time.adjust` month scans and in
`RecurIterator` yearly and monthly initialization, recurring advancement, and
`increment_monthday`. These are synchronous loops that can do substantial work
before returning an occurrence to the extension. To update the vendor bundle, verify
and extract the upstream distribution and license, then reapply those checks and run
`npm test`.
