# Example scene

Import `crimson-sakura.luma` from Luma's **Import** button. The portable bundle includes all three image assets and a 40-second scene with a forest background, an independent transparent Nezuko layer, rose glimmers, and 22 animated petals.

The scene is designed for a 5120 × 1440 virtual desktop: a 2560 × 1440 monitor on the left and a bottom-aligned 2560 × 1080 monitor on the right. Choose **Span all displays** for this layout, or adjust the scene for your own displays.

Select **Nezuko · move & resize** in the layer list. Drag in the preview to move her, or use **Position X**, **Position Y**, and **Scale**. The forest is a separate, locked layer; unlock it if you want to change its framing. Save to update an active wallpaper.

The image layers have no cursor parallax or camera drift. Petals and glimmers animate. You can also disable mouse parallax globally in **Preferences**.

The artwork is AI-generated fan art of Nezuko Kamado from *Demon Slayer*. The scene demonstrates importing artwork created with an external image-generation tool; Luma does not generate images itself.

## Petal Catch

Import [Petal Catch](petal-catch.luma) and choose **Editor → Script → Run** to approve the game. Catch petals with the pointer or arrow keys. Press R after three misses to restart. [Game source](scripts/petal-catch.js) · [Scripting API](../docs/scripting.md)

## Switchyard 04

Import [Switchyard 04](switchyard-04.luma) and choose **Editor → Script → Run**. Five crates travel through an inspection gate and a switchable conveyor junction. Press **P** to pause the line, **D** to route arriving crates to the other bay, and **S** to change belt speed. Click a control along the bottom in the preview, click the side hood to switch the route, or click the feed hood (or press **B**) to stage or remove a two-piece spare crate. Each crate entering the inspection zone activates the scanner. Open **My wallpapers → Wallpaper controls** to change the belt speed multiplier, output bay or counter color while the simulation runs. [Simulation source](scripts/switchyard.js)
