<!-- ⚠️ GENERATED FILE — DO NOT EDIT MANUALLY
     Source: extensions/tools/fdic-analysis-mcp/
     Generator: scripts/extensions/build-adapters.mjs
     Edit the canonical extension definition and re-run: npm run extensions:build -->

# FDIC Analysis MCP Tools

> **Kind:** Tool (OpenAI Connector)

FDIC analytical and comparison tool bundle. Provides health assessment, peer benchmarking, risk signal detection, credit concentration, funding profile, securities portfolio, UBPR analysis, market share, franchise footprint, holding company profile, and regional context tools.

## Tools Exposed

- `fdic_analyze_bank_health`
- `fdic_compare_peer_health`
- `fdic_detect_risk_signals`
- `fdic_compare_bank_snapshots`
- `fdic_peer_group_analysis`
- `fdic_analyze_credit_concentration`
- `fdic_analyze_funding_profile`
- `fdic_analyze_securities_portfolio`
- `fdic_ubpr_analysis`
- `fdic_market_share_analysis`
- `fdic_franchise_footprint`
- `fdic_holding_company_profile`
- `fdic_regional_context`
- `fdic_qbp_lite_data`

## Function Definitions

```json
{
  "type": "function",
  "function": {
    "name": "fdic_analyze_bank_health",
    "description": "Produce a single-bank CAMELS-style public proxy assessment scoring C, A, E, L, and proxy S (Management omitted from component scoring; inferred via overlay), with composite rating, proxy band, capital classification, multi-quarter trends, and risk signals. Public off-site proxy, not an official CAMELS rating.",
    "parameters": {
      "type": "object",
      "properties": {
        "cert": {
          "type": "integer",
          "exclusiveMinimum": 0,
          "maximum": 9007199254740991,
          "description": "FDIC Certificate Number."
        },
        "repdte": {
          "description": "Quarter-end REPDTE (YYYYMMDD). Defaults to latest quarter.",
          "type": "string",
          "pattern": "^\\d{8}$"
        },
        "quarters": {
          "default": 8,
          "description": "Prior quarters for trend analysis. Warnings always use the 4 quarters before repdte.",
          "type": "integer",
          "minimum": 1,
          "maximum": 20
        }
      },
      "required": [
        "cert"
      ],
      "additionalProperties": false
    }
  }
}
```

```json
{
  "type": "function",
  "function": {
    "name": "fdic_compare_peer_health",
    "description": "Compare public CAMELS-style proxy scores across institutions selected by certs (up to 50), state, or asset_min/asset_max, optionally highlighting a subject cert (auto-deriving and broadening peers if <10 match). Prefer metrics[] and proxy_summary for UI bindings; peer_context.subject_percentiles is deprecated. Public off-site proxy, not official supervisory ratings.",
    "parameters": {
      "type": "object",
      "properties": {
        "cert": {
          "description": "Subject CERT to highlight.",
          "type": "integer",
          "exclusiveMinimum": 0,
          "maximum": 9007199254740991
        },
        "certs": {
          "description": "Explicit CERT list (max 50).",
          "maxItems": 50,
          "type": "array",
          "items": {
            "type": "integer",
            "exclusiveMinimum": 0,
            "maximum": 9007199254740991
          }
        },
        "state": {
          "description": "Two-letter state code (e.g., \"WY\").",
          "type": "string",
          "pattern": "^[A-Z]{2}$"
        },
        "asset_min": {
          "description": "Min assets ($thousands).",
          "type": "number",
          "exclusiveMinimum": 0
        },
        "asset_max": {
          "description": "Max assets ($thousands).",
          "type": "number",
          "exclusiveMinimum": 0
        },
        "repdte": {
          "description": "Quarter-end REPDTE (YYYYMMDD). Defaults to latest quarter.",
          "type": "string",
          "pattern": "^\\d{8}$"
        },
        "sort_by": {
          "default": "composite",
          "description": "Sort by composite or CAMELS component.",
          "type": "string",
          "enum": [
            "composite",
            "capital",
            "asset_quality",
            "earnings",
            "liquidity",
            "sensitivity"
          ]
        },
        "limit": {
          "default": 25,
          "description": "Max institutions returned.",
          "type": "integer",
          "minimum": 1,
          "maximum": 100
        }
      },
      "additionalProperties": false
    }
  }
}
```

```json
{
  "type": "function",
  "function": {
    "name": "fdic_detect_risk_signals",
    "description": "Scan FDIC-insured institutions (by state, certs up to 50, or asset_min/asset_max) for standardized critical/warning/info early-warning risk signals (capital, credit, earnings, funding, rate risk, trends) ranked by severity. Public off-site proxy, not official supervisory ratings.",
    "parameters": {
      "type": "object",
      "properties": {
        "state": {
          "description": "Two-letter state code to scan active banks.",
          "type": "string",
          "pattern": "^[A-Z]{2}$"
        },
        "certs": {
          "description": "Explicit CERTs to scan (max 50).",
          "maxItems": 50,
          "type": "array",
          "items": {
            "type": "integer",
            "exclusiveMinimum": 0,
            "maximum": 9007199254740991
          }
        },
        "asset_min": {
          "description": "Min assets ($thousands).",
          "type": "number",
          "exclusiveMinimum": 0
        },
        "asset_max": {
          "description": "Max assets ($thousands).",
          "type": "number",
          "exclusiveMinimum": 0
        },
        "repdte": {
          "description": "Quarter-end REPDTE (YYYYMMDD). Defaults to latest quarter.",
          "type": "string",
          "pattern": "^\\d{8}$"
        },
        "min_severity": {
          "default": "warning",
          "description": "Min signal severity.",
          "type": "string",
          "enum": [
            "info",
            "warning",
            "critical"
          ]
        },
        "quarters": {
          "default": 4,
          "description": "Prior quarters for trend checks. Warnings always use the 4 quarters before repdte.",
          "type": "integer",
          "minimum": 1,
          "maximum": 12
        },
        "limit": {
          "default": 25,
          "description": "Max flagged institutions.",
          "type": "integer",
          "minimum": 1,
          "maximum": 100
        }
      },
      "additionalProperties": false
    }
  }
}
```

```json
{
  "type": "function",
  "function": {
    "name": "fdic_compare_bank_snapshots",
    "description": "Compare FDIC financial and optional office-count snapshots (or quarterly time series) across institutions selected by state or certs, ranked by growth, profitability, or efficiency deltas with derived metrics and insight tags.",
    "parameters": {
      "type": "object",
      "properties": {
        "state": {
          "description": "State name for roster filter (e.g., \"North Carolina\").",
          "type": "string"
        },
        "certs": {
          "description": "Explicit CERT list to compare (max 100).",
          "maxItems": 100,
          "type": "array",
          "items": {
            "type": "integer",
            "exclusiveMinimum": 0,
            "maximum": 9007199254740991
          }
        },
        "institution_filters": {
          "description": "Extra institution filter (e.g., BKCLASS:N, CITY:\"Charlotte\").",
          "type": "string"
        },
        "active_only": {
          "default": true,
          "description": "Active institutions only.",
          "type": "boolean"
        },
        "start_repdte": {
          "description": "Start quarter-end REPDTE (YYYYMMDD). Defaults to 1 year before end_repdte.",
          "type": "string",
          "pattern": "^\\d{8}$"
        },
        "end_repdte": {
          "description": "End quarter-end REPDTE (YYYYMMDD, > start_repdte). Defaults to latest published quarter.",
          "type": "string",
          "pattern": "^\\d{8}$"
        },
        "analysis_mode": {
          "default": "snapshot",
          "description": "Two-point snapshot or quarterly timeseries.",
          "type": "string",
          "enum": [
            "snapshot",
            "timeseries"
          ]
        },
        "include_demographics": {
          "default": true,
          "description": "Include office-count deltas from demographics.",
          "type": "boolean"
        },
        "limit": {
          "default": 10,
          "description": "Max ranked results.",
          "type": "integer",
          "minimum": 1,
          "maximum": 100
        },
        "sort_by": {
          "default": "asset_growth",
          "description": "Ranking metric for institution deltas.",
          "type": "string",
          "enum": [
            "asset_growth",
            "asset_growth_pct",
            "dep_growth",
            "dep_growth_pct",
            "netinc_change",
            "netinc_change_pct",
            "roa_change",
            "roe_change",
            "offices_change",
            "assets_per_office_change",
            "deposits_per_office_change",
            "deposits_to_assets_change"
          ]
        },
        "sort_order": {
          "default": "DESC",
          "description": "Sort direction.",
          "type": "string",
          "enum": [
            "ASC",
            "DESC"
          ]
        }
      },
      "additionalProperties": false
    }
  }
}
```

```json
{
  "type": "function",
  "function": {
    "name": "fdic_peer_group_analysis",
    "description": "Build a peer group at a single report date (auto-derived from subject cert, explicit asset/charter/state/filter criteria, or cert with overrides) and rank 10 financial/efficiency metrics using competition rank, percentiles, and peer medians.",
    "parameters": {
      "type": "object",
      "properties": {
        "cert": {
          "description": "Subject CERT; auto-derives peer criteria and ranks bank against peers.",
          "type": "integer",
          "exclusiveMinimum": 0,
          "maximum": 9007199254740991
        },
        "repdte": {
          "description": "Quarter-end REPDTE (YYYYMMDD: 0331/0630/0930/1231). Defaults to latest published quarter.",
          "type": "string",
          "pattern": "^\\d{8}$"
        },
        "asset_min": {
          "description": "Min total assets ($thousands); defaults to 50% of subject's assets when cert given.",
          "type": "number",
          "exclusiveMinimum": 0
        },
        "asset_max": {
          "description": "Max total assets ($thousands); defaults to 200% of subject's assets when cert given.",
          "type": "number",
          "exclusiveMinimum": 0
        },
        "charter_classes": {
          "description": "Charter classes (e.g., [\"N\", \"SM\"]); defaults to subject's charter when cert given.",
          "type": "array",
          "items": {
            "type": "string"
          }
        },
        "state": {
          "description": "Two-letter state code (e.g., \"NC\").",
          "type": "string",
          "pattern": "^[A-Z]{2}$"
        },
        "raw_filter": {
          "description": "Extra ElasticSearch filter appended with AND.",
          "type": "string"
        },
        "active_only": {
          "default": true,
          "description": "Active institutions only (ACTIVE:1).",
          "type": "boolean"
        },
        "extra_fields": {
          "description": "Extra raw FDIC fields to include (does not affect selection).",
          "type": "array",
          "items": {
            "type": "string"
          }
        },
        "limit": {
          "default": 50,
          "description": "Max peers returned (all matched peers are ranked).",
          "type": "integer",
          "minimum": 1,
          "maximum": 500
        }
      },
      "additionalProperties": false
    }
  }
}
```

```json
{
  "type": "function",
  "function": {
    "name": "fdic_analyze_credit_concentration",
    "description": "Analyze loan portfolio composition (CRE, C&I, consumer, residential, ag) and CRE/construction concentration relative to capital per 2006 interagency guidance thresholds.",
    "parameters": {
      "type": "object",
      "properties": {
        "cert": {
          "type": "integer",
          "exclusiveMinimum": 0,
          "maximum": 9007199254740991,
          "description": "FDIC Certificate Number"
        },
        "repdte": {
          "description": "Report date (YYYYMMDD). Defaults to most recent quarter.",
          "type": "string",
          "pattern": "^\\d{8}$"
        }
      },
      "required": [
        "cert"
      ],
      "additionalProperties": false
    }
  }
}
```

```json
{
  "type": "function",
  "function": {
    "name": "fdic_analyze_funding_profile",
    "description": "Analyze deposit composition (core, brokered, foreign), wholesale funding and FHLB reliance, cash ratio, and supervisory funding risk signals.",
    "parameters": {
      "type": "object",
      "properties": {
        "cert": {
          "type": "integer",
          "exclusiveMinimum": 0,
          "maximum": 9007199254740991,
          "description": "FDIC Certificate Number"
        },
        "repdte": {
          "description": "Report date (YYYYMMDD). Defaults to most recent quarter.",
          "type": "string",
          "pattern": "^\\d{8}$"
        }
      },
      "required": [
        "cert"
      ],
      "additionalProperties": false
    }
  }
}
```

```json
{
  "type": "function",
  "function": {
    "name": "fdic_analyze_securities_portfolio",
    "description": "Analyze securities portfolio size relative to assets and capital, MBS concentration, and rate/concentration risk signals (AFS/HTM breakdown is unavailable from the FDIC API).",
    "parameters": {
      "type": "object",
      "properties": {
        "cert": {
          "type": "integer",
          "exclusiveMinimum": 0,
          "maximum": 9007199254740991,
          "description": "FDIC Certificate Number"
        },
        "repdte": {
          "description": "Report date (YYYYMMDD). Defaults to most recent quarter.",
          "type": "string",
          "pattern": "^\\d{8}$"
        }
      },
      "required": [
        "cert"
      ],
      "additionalProperties": false
    }
  }
}
```

```json
{
  "type": "function",
  "function": {
    "name": "fdic_ubpr_analysis",
    "description": "Compute UBPR-equivalent Call Report ratios (not official FFIEC UBPR): summary ratios (ROA, ROE, NIM, efficiency), loan mix, capital adequacy, liquidity, and YoY asset/loan/deposit growth.",
    "parameters": {
      "type": "object",
      "properties": {
        "cert": {
          "type": "integer",
          "exclusiveMinimum": 0,
          "maximum": 9007199254740991,
          "description": "FDIC Certificate Number"
        },
        "repdte": {
          "description": "Report date (YYYYMMDD). Defaults to most recent quarter.",
          "type": "string",
          "minLength": 8,
          "maxLength": 8
        }
      },
      "required": [
        "cert"
      ],
      "additionalProperties": false
    }
  }
}
```

```json
{
  "type": "function",
  "function": {
    "name": "fdic_market_share_analysis",
    "description": "Analyze deposit market share and DOJ/FTC HHI concentration for an MSA (numeric MSABR code) or city+state using FDIC Summary of Deposits (SOD) data, optionally highlighting a cert.",
    "parameters": {
      "type": "object",
      "properties": {
        "msa": {
          "description": "Numeric FDIC MSABR code (e.g., 19100). Look up via fdic_search_sod.",
          "type": "integer",
          "exclusiveMinimum": 0,
          "maximum": 9007199254740991
        },
        "city": {
          "description": "Branch city (e.g., \"Austin\"). Requires state.",
          "type": "string"
        },
        "state": {
          "description": "Two-letter state code (e.g., TX). Required with city.",
          "type": "string",
          "minLength": 2,
          "maxLength": 2
        },
        "year": {
          "description": "SOD report year (1994+). Defaults to latest.",
          "type": "integer",
          "minimum": 1994,
          "maximum": 9007199254740991
        },
        "cert": {
          "description": "CERT to highlight in results.",
          "type": "integer",
          "exclusiveMinimum": 0,
          "maximum": 9007199254740991
        }
      },
      "additionalProperties": false
    }
  }
}
```

```json
{
  "type": "function",
  "function": {
    "name": "fdic_franchise_footprint",
    "description": "Analyze an institution's branch and deposit distribution across MSAs (and \"Non-MSA / Rural\") using FDIC Summary of Deposits (SOD) data.",
    "parameters": {
      "type": "object",
      "properties": {
        "cert": {
          "type": "integer",
          "exclusiveMinimum": 0,
          "maximum": 9007199254740991,
          "description": "FDIC Certificate Number"
        },
        "year": {
          "description": "SOD report year. Defaults to most recent.",
          "type": "integer",
          "minimum": 1994,
          "maximum": 9007199254740991
        }
      },
      "required": [
        "cert"
      ],
      "additionalProperties": false
    }
  }
}
```

```json
{
  "type": "function",
  "function": {
    "name": "fdic_holding_company_profile",
    "description": "Profile a bank holding company (by hc_name or any subsidiary cert) with consolidated assets, deposits, asset-weighted ROA/equity, and per-subsidiary metrics.",
    "parameters": {
      "type": "object",
      "properties": {
        "hc_name": {
          "description": "Holding company name (NAMEHCR, e.g., \"JPMORGAN CHASE & CO\").",
          "type": "string"
        },
        "cert": {
          "description": "Subsidiary CERT; resolves its holding company and profiles all subsidiaries.",
          "type": "integer",
          "exclusiveMinimum": 0,
          "maximum": 9007199254740991
        }
      },
      "additionalProperties": false
    }
  }
}
```

```json
{
  "type": "function",
  "function": {
    "name": "fdic_regional_context",
    "description": "Overlay FRED macro/regional indicators (state and national unemployment, fed funds rate, trends) onto a bank's state via cert or state. Uses FRED_API_KEY when set; degrades gracefully without it.",
    "parameters": {
      "type": "object",
      "properties": {
        "cert": {
          "description": "FDIC CERT (auto-detects state).",
          "type": "integer",
          "exclusiveMinimum": 0,
          "maximum": 9007199254740991
        },
        "state": {
          "description": "Two-letter state code (e.g., TX).",
          "type": "string",
          "minLength": 2,
          "maxLength": 2
        },
        "repdte": {
          "description": "Reference REPDTE (YYYYMMDD); fetches 2 prior years of FRED data.",
          "type": "string",
          "pattern": "^\\d{8}$"
        }
      },
      "additionalProperties": false
    }
  }
}
```

```json
{
  "type": "function",
  "function": {
    "name": "fdic_qbp_lite_data",
    "description": "Build chart-ready data for a concise QBP Lite report from reproducible public BankFind quarterly financials. Includes executive snapshot metrics, trend series, community-bank comparison data, source notes, and explicit exclusions for non-public or non-BankFind QBP items.",
    "parameters": {
      "type": "object",
      "properties": {
        "repdte": {
          "description": "Quarter-end REPDTE (YYYYMMDD); defaults to latest published quarter.",
          "type": "string",
          "pattern": "^\\d{8}$"
        },
        "trend_quarters": {
          "default": 20,
          "description": "Quarterly observations to return for trends.",
          "type": "integer",
          "minimum": 8,
          "maximum": 40
        },
        "include_community_banks": {
          "default": true,
          "description": "Include community-bank vs. industry comparison.",
          "type": "boolean"
        }
      },
      "additionalProperties": false
    }
  }
}
```
