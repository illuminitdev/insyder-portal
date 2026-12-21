import { describe, expect, it } from "vitest";
import { parseRssOrAtom } from "./blogRss.js";

describe("parseRssOrAtom", () => {
  it("parses RSS 2.0 items and strips HTML", () => {
    const xml = `<?xml version="1.0" encoding="UTF-8"?>
      <rss version="2.0"><channel><title>Infra News</title>
        <item>
          <title><![CDATA[New Hyperscale Data Center Announced]]></title>
          <link>https://example.com/news/dc-announced</link>
          <description><![CDATA[<p>A <strong>50MW</strong> facility is planned for 2027.</p>]]></description>
          <media:content url="https://example.com/news/dc.jpg" medium="image" />
          <category>Data Centers</category>
          <pubDate>Mon, 21 Dec 2026 09:00:00 GMT</pubDate>
        </item>
      </channel></rss>`;

    const items = parseRssOrAtom(xml);
    expect(items).toHaveLength(1);
    expect(items[0]!.title).toBe("New Hyperscale Data Center Announced");
    expect(items[0]!.link).toBe("https://example.com/news/dc-announced");
    expect(items[0]!.summary).toBe("A 50MW facility is planned for 2027.");
    expect(items[0]!.imageUrl).toBe("https://example.com/news/dc.jpg");
    expect(items[0]!.categories).toEqual(["Data Centers"]);
  });

  it("parses Atom entries", () => {
    const xml = `<?xml version="1.0" encoding="utf-8"?>
      <feed xmlns="http://www.w3.org/2005/Atom">
        <entry>
          <title>Cloud Repatriation Trends</title>
          <link href="https://example.com/atom/cloud-trends" />
          <summary>Enterprises are moving select AI workloads to dedicated clusters.</summary>
          <category term="Cloud" />
          <updated>2026-12-21T08:00:00Z</updated>
        </entry>
      </feed>`;

    const items = parseRssOrAtom(xml);
    expect(items).toHaveLength(1);
    expect(items[0]!.title).toBe("Cloud Repatriation Trends");
    expect(items[0]!.link).toBe("https://example.com/atom/cloud-trends");
    expect(items[0]!.categories).toEqual(["Cloud"]);
  });
});
