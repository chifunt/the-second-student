import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { before, describe, test } from "node:test";
import { loadSourceModules } from "./helpers/loadSource.mjs";
import { readWorkbookTables } from "./helpers/workbook.mjs";

let stats;
let surveySource;
let sourceNotes;
let evidence;
let lookups;

before(async () => {
  const modules = await loadSourceModules([
    "/src/data/surveyStats.ts",
    "/src/data/evidence.ts",
    "/src/data/statLookups.ts",
  ]);
  ({ stats, surveySource, sourceNotes } = modules["/src/data/surveyStats.ts"]);
  ({ evidence } = modules["/src/data/evidence.ts"]);
  lookups = modules["/src/data/statLookups.ts"];
});

const sum = (items) => items.reduce((total, item) => total + item.value, 0);
const valueOf = (items, label) => items.find((item) => item.label === label)?.value;

function collectPercentages(value, path = "stats", out = []) {
  if (typeof value === "number") {
    out.push([path, value]);
  } else if (Array.isArray(value)) {
    value.forEach((item, index) => collectPercentages(item, `${path}[${index}]`, out));
  } else if (value && typeof value === "object") {
    Object.entries(value).forEach(([key, item]) => {
      if (key !== "sourceTable") {
        collectPercentages(item, `${path}.${key}`, out);
      }
    });
  }

  return out;
}

describe("survey stats are internally consistent", () => {
  test("every displayed figure is a whole percentage between 0 and 100", () => {
    for (const [path, value] of collectPercentages(stats)) {
      assert.ok(
        Number.isInteger(value) && value >= 0 && value <= 100,
        `${path} = ${value}`,
      );
    }
  });

  test("single-choice questions sum to 100%", () => {
    assert.equal(sum(stats.experienceGrouped), 100);
    assert.equal(sum(stats.experienceDetailed), 100);
    assert.equal(sum(stats.sourceBalanceGrouped), 100);
    assert.equal(sum(stats.sourceBalanceDetailed), 100);
    assert.equal(sum(evidence.lonelinessImpact.breakdown), 100);
    const { lessLonely, noImpact, moreLonely } = stats.loneliness;
    assert.equal(lessLonely + noImpact + moreLonely, 100);
  });

  test("grouped values equal the sum of their detailed responses", () => {
    const experience = stats.experienceDetailed;
    assert.equal(
      valueOf(stats.experienceGrouped, "Better"),
      valueOf(experience, "Somewhat better") +
        valueOf(experience, "Significantly better"),
    );
    assert.equal(
      valueOf(stats.experienceGrouped, "Worse"),
      valueOf(experience, "Somewhat worse") + valueOf(experience, "Significantly worse"),
    );

    const balance = stats.sourceBalanceDetailed;
    assert.equal(
      valueOf(stats.sourceBalanceGrouped, "AI-first"),
      valueOf(balance, "Mostly AI, rarely traditional sources") +
        valueOf(balance, "Both, but AI more"),
    );
    assert.equal(
      valueOf(stats.sourceBalanceGrouped, "Traditional-first"),
      valueOf(balance, "Both, but traditional sources more") +
        valueOf(balance, "Mostly traditional sources"),
    );

    const loneliness = evidence.lonelinessImpact.breakdown;
    assert.equal(
      stats.loneliness.lessLonely,
      valueOf(loneliness, "Significantly less lonely") +
        valueOf(loneliness, "Somewhat less lonely"),
    );
    assert.equal(
      stats.loneliness.moreLonely,
      valueOf(loneliness, "Somewhat more lonely") +
        valueOf(loneliness, "Significantly more lonely"),
    );
  });

  test("keyed shortcuts match the grouped arrays the charts render", () => {
    assert.deepEqual(
      [stats.experience.better, stats.experience.noImpact, stats.experience.worse],
      stats.experienceGrouped.map((item) => item.value),
    );
    assert.deepEqual(
      [
        stats.sourceBalance.aiFirst,
        stats.sourceBalance.balanced,
        stats.sourceBalance.traditionalFirst,
      ],
      stats.sourceBalanceGrouped.map((item) => item.value),
    );
  });

  test("named lookups resolve and fail loudly on unknown labels", () => {
    assert.equal(lookups.getAssessmentUse("Explain concepts").value, 61);
    assert.equal(lookups.getExperienceGroup("Worse").value, stats.experience.worse);
    assert.equal(
      lookups.getSourceBalanceGroup("Balanced").value,
      stats.sourceBalance.balanced,
    );
    assert.throws(
      () => lookups.getAssessmentUse("Not a survey row"),
      /Missing survey stat/,
    );
  });

  test("evidence citations agree with each stat's source table", () => {
    const cites = (source, table) =>
      new RegExp(`\\bTables?\\b[^/]*\\b${table}\\b`).test(source);

    for (const [key, card] of [
      ["barriers", evidence.barriers],
      ["motivations", evidence.motivations],
      ["assessmentUses", evidence.assessmentUses],
    ]) {
      for (const datum of stats[key]) {
        const table = datum.sourceTable.replace("Table ", "");
        assert.ok(
          cites(card.source, table),
          `${key}: "${card.source}" vs ${datum.sourceTable}`,
        );
      }
    }
    assert.ok(cites(evidence.experience.source, 37));
    assert.ok(cites(evidence.sourceBalance.source, 38));
    assert.ok(cites(evidence.lonelinessImpact.source, 36));
    assert.ok(cites(evidence.companionshipUse.source, 17));
    for (const table of [28, 29, 31, 32]) {
      assert.ok(
        cites(evidence.supportGap.source, table),
        `support gap cites Table ${table}`,
      );
    }
    assert.ok(cites(evidence.finalRecap.skills.source, 29));
    assert.ok(cites(evidence.finalRecap.support.source, 31));
  });

  test("source metadata names the survey and its sample", () => {
    assert.equal(surveySource.reportNumber, "HEPI Report 199");
    assert.equal(surveySource.respondents, 1054);
    assert.match(surveySource.sample, /^1,054 /);
    assert.match(surveySource.url, /^https:\/\/www\.hepi\.ac\.uk\//);
    assert.match(sourceNotes.quotes, /no respondent identified/);
  });
});

// The workbook is not committed (it lives in the ignored design folder). Point
// HEPI_WORKBOOK at it, or keep it at its usual path, to verify every displayed
// figure against the weighted Total column.
const workbookPath =
  process.env.HEPI_WORKBOOK ??
  fileURLToPath(
    new URL(
      "../claude-design_the-second-student/uploads/Third-version-of-2026-weighted-data.xlsx",
      import.meta.url,
    ),
  );

describe(
  "displayed figures match the weighted workbook",
  { skip: !existsSync(workbookPath) && "workbook not available" },
  () => {
    let tables;

    before(() => {
      tables = readWorkbookTables(workbookPath);
    });

    const share = (table, labelStart) => {
      const row = tables
        .get(`Table ${table}`)
        ?.rows.find((item) =>
          item.label.toLowerCase().startsWith(labelStart.toLowerCase()),
        );

      assert.ok(row, `Table ${table} has a row starting "${labelStart}"`);
      return row.share * 100;
    };
    const pct = (table, labelStart) => Math.round(share(table, labelStart));

    test("every cited table is present in the workbook", () => {
      for (const table of [17, 18, 28, 29, 31, 32, 33, 34, 36, 37, 38]) {
        const rows = tables.get(`Table ${table}`)?.rows ?? [];
        assert.ok(rows.length > 0, `Table ${table} parsed`);
      }
    });

    test("headline adoption figures (Tables 17 and 18)", () => {
      assert.equal(100 - pct(17, "None of the above"), stats.adoption.aiUse);
      assert.equal(100 - pct(18, "None of the above"), stats.adoption.genAiAssessment);
      assert.equal(pct(17, "For friendship, company"), stats.loneliness.companionshipUse);
    });

    test("assessed-work uses (Table 18)", () => {
      const rows = {
        "Explain concepts": "Used an AI assistant to explain concepts",
        "Summarise a relevant article": "Used AI to summarise a relevant article",
        "Suggest research ideas": "Used an AI assistant to suggest ideas for research",
        "Structure thoughts": "Used AI to structure my thoughts",
        "Search the internet": "Use AI to search the internet",
        "Generate text, then edit": "Used AI to generate text, which I then edited",
        "Include AI text directly": "Included AI-generated text directly",
      };

      for (const datum of stats.assessmentUses) {
        assert.equal(pct(18, rows[datum.label]), datum.value, datum.label);
      }
    });

    test("motivations (Table 33) and barriers (Table 34)", () => {
      const motivations = {
        "Improve quality of work": "To improve the quality of my work",
        "Save time": "To save me time",
        "Instant support": "To get instant support",
        "Personalised support": "To get personalised support",
        "Outside traditional study hours":
          "To get support outside of traditional study hours",
      };
      const barriers = {
        "Being accused of cheating": "Being accused of cheating",
        "False results / hallucinations": "Getting false results",
        "Biased results": "Getting biased results",
        "Environmental impact": "The environmental impact",
        "Institution discourages or bans AI": "My institution discourages or bans",
      };

      for (const datum of stats.motivations) {
        assert.equal(pct(33, motivations[datum.label]), datum.value, datum.label);
      }
      for (const datum of stats.barriers) {
        assert.equal(pct(34, barriers[datum.label]), datum.value, datum.label);
      }
    });

    test("support gap (Tables 28, 29, 31, 32)", () => {
      assert.equal(pct(28, "NET: Agree"), stats.supportGap.shouldProvideTools);
      assert.equal(pct(29, "NET: Agree"), stats.supportGap.essentialSkills);
      assert.equal(pct(31, "NET: Agree"), stats.supportGap.staffCareerSupport);
      assert.equal(pct(32, "Yes"), stats.supportGap.doesProvideTools);
    });

    test("loneliness impact (Table 36)", () => {
      const rows = {
        "Significantly less lonely": "AI leads to me feeling significantly less",
        "Somewhat less lonely": "AI leads to me feeling somewhat less",
        "No impact": "AI does not have an impact",
        "Somewhat more lonely": "AI leads to me feeling somewhat more",
        "Significantly more lonely": "AI leads to me feeling significantly more",
      };

      for (const datum of evidence.lonelinessImpact.breakdown) {
        assert.equal(pct(36, rows[datum.label]), datum.value, datum.label);
      }
      assert.equal(pct(36, "AI does not have an impact"), stats.loneliness.noImpact);
    });

    test("student experience (Table 37) and source balance (Table 38)", () => {
      const experience = {
        "Significantly worse": "AI has made my student experience significantly worse",
        "Somewhat worse": "AI has made my student experience somewhat worse",
        "No significant impact": "AI has not had a significant impact",
        "Somewhat better": "AI has made my student experience somewhat better",
        "Significantly better": "AI has made my student experience significantly better",
      };
      const balance = {
        "Mostly AI, rarely traditional sources": "I mostly use generative AI",
        "Both, but AI more":
          "I use both generative AI and traditional sources, but I use AI more",
        "Equal balance": "I use an equal balance",
        "Both, but traditional sources more":
          "I use both generative AI and traditional sources, but I use traditional",
        "Mostly traditional sources": "I mostly use traditional sources",
      };

      for (const datum of stats.experienceDetailed) {
        assert.equal(pct(37, experience[datum.label]), datum.value, datum.label);
      }
      for (const datum of stats.sourceBalanceDetailed) {
        assert.equal(pct(38, balance[datum.label]), datum.value, datum.label);
      }

      // Grouped bars are rounded from the unrounded shares, not summed roundings.
      const grouped = (table, labels) =>
        Math.round(labels.reduce((total, label) => total + share(table, label), 0));
      assert.equal(
        grouped(37, [experience["Somewhat better"], experience["Significantly better"]]),
        stats.experience.better,
      );
      assert.equal(
        grouped(37, [experience["Somewhat worse"], experience["Significantly worse"]]),
        stats.experience.worse,
      );
      assert.equal(
        grouped(38, [
          balance["Mostly AI, rarely traditional sources"],
          balance["Both, but AI more"],
        ]),
        stats.sourceBalance.aiFirst,
      );
    });
  },
);
