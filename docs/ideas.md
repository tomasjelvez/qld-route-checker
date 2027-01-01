# Ideas outside the current scope

Logged so they are not lost. None of these are planned.

- **Queensland Rail low-clearance bridges.** Brisbane City Council publishes _Road height
  restrictions — Queensland Rail_ (106 records, CC BY 4.0, signed clearances, points) on
  `data.brisbane.qld.gov.au` (`road-restrictions-qr`). It could fill gaps for rail bridges over
  local roads. Found in Phase 0.
- **Valhalla `trace_attributes`.** It returns per-edge `bridge` / `tunnel` flags, which could
  strengthen the `over` / `under` decision for Valhalla routes. It would make the result depend on
  the provider, so the provider-neutral OSM evidence is used instead.
- **Match BCC points by description.** Descriptions follow the pattern "X under Y", which could be
  matched to OSM ways to turn point records into a usable relation.
- **Investigate why the truck profile avoids Airport Link** and the Gold Coast Hwy underpass even
  though OSM allows 4.6 m there (tunnel or hazmat costing?).
