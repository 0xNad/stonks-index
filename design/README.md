# Stonks Index design mock

Open `mockup.html` to see the five-screen static mock. All figures come from the single
pilot round in `research/pilot/pilot.json`. The round was collected through coding tools
and is an illustration. The Verify button hashes the embedded round locally.

`mockup.html` is a local build and is not in the repository, and neither are the pilot data and the brand
art it embeds (see the root README and `assets/README.md`). Rebuild from the repository root with
`python3 design/build_mock.py`. The build uses
only the Python standard library. The generated HTML contains the data, artwork, and
fonts, and works offline. Set `data-art="off"` on the page’s body to hide the figures.
