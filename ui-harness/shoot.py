from pathlib import Path

from playwright.sync_api import sync_playwright

# Writes beside this harness: <harness>/../screenshots
OUT = str(Path(__file__).resolve().parent.parent / "screenshots")
errors = []
with sync_playwright() as p:
    b = p.chromium.launch()
    pg = b.new_page(viewport={"width": 900, "height": 1400}, device_scale_factor=2)
    pg.on("console", lambda m: m.type == "error" and errors.append(m.text))
    pg.on("pageerror", lambda e: errors.append(str(e)))
    for scene in ["resolved", "regressed"]:
        pg.goto(f"http://localhost:5199/?scene={scene}", wait_until="networkidle")
        pg.wait_for_timeout(1200)
        # The blocks that change: Status at the top, Versions further down.
        pg.locator("section[aria-label='Status']").screenshot(path=f"{OUT}/status-{scene}.png")
        pg.locator("section[aria-label='Versions']").screenshot(path=f"{OUT}/versions-{scene}.png")
        pg.screenshot(path=f"{OUT}/panel-{scene}.png", full_page=True)
    for scene in ["dialog", "dialog-branch"]:
        pg.goto(f"http://localhost:5199/?scene={scene}", wait_until="networkidle")
        pg.wait_for_timeout(500)
        pg.get_by_label("Signal status").click()
        pg.get_by_role("option", name="Resolved").click()
        pg.get_by_label("Reason").click()
        pg.get_by_role("option", name="PR was merged").click()
        if scene == "dialog":
            pg.get_by_role("radio", name="A new version has this problem").check()
        pg.locator("textarea").fill("Fixed in #412 (v1.4.3)")
        pg.wait_for_timeout(400)
        pg.get_by_role("dialog").screenshot(path=f"{OUT}/{scene}.png")
    print("errors:", errors[:5])
    b.close()
