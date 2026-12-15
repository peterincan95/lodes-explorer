# MI employer guesses

The biggest workplace sites in the 2021 LODES table, down to 4,664 jobs: 44 sites, 420,709 jobs.
Guesses come from each site's LODES profile (sector mix, public share, share at 500+ employee firms, pay) and its location, with no web lookups.
Built by `scripts/employer_sites.py` and `scripts/employer_guesses.py`; full evidence in `mi_employer_guesses.csv`.

## High confidence (27 sites, 286,110 jobs)

| # | Jobs | City | Likely employer | Second | Note | Top sectors |
|---|---|---|---|---|---|---|
| 1 | 29,249 | Warren | General Motors (Warren Tech Center) |  |  | Professional services 75%; Management of companies 25%; Admin/support 0% |
| 2 | 28,851 | Ann Arbor | University of Michigan |  |  | Education 100%; Admin/support 0%; Professional services 0% |
| 4 | 19,939 | Detroit | Rocket Mortgage |  | downtown Detroit | Finance 85%; Admin/support 12%; Professional services 1% |
| 5 | 18,313 | Grand Rapids | Corewell Health Butterworth Hospital |  |  | Health care 100%; Wholesale 0%; Professional services 0% |
| 7 | 14,404 | Ann Arbor | Michigan Medicine |  |  | Health care 100%; Professional services 0%; Food/lodging 0% |
| 8 | 14,001 | Auburn Hills | Stellantis |  | Auburn Hills headquarters | Professional services 69%; Management of companies 30%; Education 0% |
| 9 | 13,778 | Detroit | Henry Ford Hospital |  |  | Health care 100%; Finance 0%; Professional services 0% |
| 10 | 13,195 | Royal Oak | Corewell Health William Beaumont University Hospital |  |  | Health care 98%; Food/lodging 1%; Retail 0% |
| 11 | 12,696 | East Lansing | Michigan State University |  |  | Education 100%; Admin/support 0%; Professional services 0% |
| 12 | 10,957 | Pontiac | United Wholesale Mortgage |  | Pontiac | Finance 94%; Manufacturing 3%; Professional services 1% |
| 13 | 9,093 | Warren | Stellantis (Warren Truck Assembly) |  |  | Manufacturing 100%; Transport/warehousing 0%; Wholesale 0% |
| 16 | 8,311 | Dearborn | Ford (Rouge Complex) |  |  | Manufacturing 98%; Admin/support 1%; Construction 0% |
| 18 | 8,137 | Detroit | Detroit Public Schools |  | Fisher Building | Education 74%; Health care 12%; Professional services 8% |
| 19 | 8,077 | Lansing | University of Michigan Health-Sparrow |  |  | Health care 100%; Admin/support 0%; Food/lodging 0% |
| 21 | 7,801 | Detroit | City of Detroit | Wayne County | municipal centre | Public administration 99%; Other services 0%; Real estate 0% |
| 22 | 7,641 | Romulus | Detroit Airport |  | airlines and airport services | Transport/warehousing 94%; Food/lodging 5%; Real estate 1% |
| 23 | 7,251 | Detroit | Detroit Medical Center |  |  | Health care 93%; Professional services 3%; Education 2% |
| 27 | 6,678 | Flint | General Motors (Flint Assembly) |  |  | Manufacturing 90%; Transport/warehousing 4%; Professional services 3% |
| 29 | 6,303 | Grand Rapids | Trinity Health Grand Rapids Hospital |  |  | Health care 98%; Manufacturing 2%; Admin/support 0% |
| 32 | 5,793 | Detroit | Stellantis (Detroit Assembly Complex) |  |  | Manufacturing 99%; Other services 1%; Transport/warehousing 1% |
| 33 | 5,697 | Kalamazoo | Western Michigan University |  |  | Education 99%; Admin/support 0%; Professional services 0% |
| 34 | 5,432 | Detroit | Wayne State University |  |  | Education 99%; Manufacturing 1%; Admin/support 0% |
| 37 | 5,234 | Traverse City | Munson Medical Center |  |  | Health care 98%; Retail 1%; Other services 0% |
| 38 | 5,152 | Milford charter township (Oakland, MI) | General Motors (Milford Proving Ground) |  |  | Professional services 100%; Wholesale 0%; Management of companies 0% |
| 40 | 4,746 | Jackson | Henry Ford Jackson Hospital |  |  | Health care 99%; Admin/support 1% |
| 41 | 4,717 | Wayne | Ford (Michigan Assembly Plant) |  | Wayne | Manufacturing 100%; Construction 0%; Wholesale 0% |
| 44 | 4,664 | Troy | Corewell Health Beaumont Troy Hospital |  |  | Health care 100%; Arts/recreation 0%; Admin/support 0% |

## Medium confidence (2 sites, 11,241 jobs)

| # | Jobs | City | Likely employer | Second | Note | Top sectors |
|---|---|---|---|---|---|---|
| 28 | 6,561 | Zeeland | Gentex |  | Zeeland | Manufacturing 99%; Wholesale 1%; Real estate 0% |
| 43 | 4,680 | Farmington Hills | Bosch |  | Farmington Hills | Manufacturing 69%; Professional services 7%; Information 6% |

## Low confidence (4 sites, 53,739 jobs)

| # | Jobs | City | Likely employer | Second | Note | Top sectors |
|---|---|---|---|---|---|---|
| 3 | 22,101 | Lansing | State home care programme |  | very low pay, public | Health care 96%; Public administration 3%; Professional services 0% |
| 6 | 15,660 | Kentwood | Staffing company |  | Kentwood | Admin/support 97%; Manufacturing 1%; Wholesale 1% |
| 17 | 8,177 | Dearborn | Henry Ford Health |  |  | Health care 93%; Professional services 7%; Information 0% |
| 20 | 7,801 | Grand Rapids | Fifth Third Bank |  |  | Finance 98%; Education 2%; Admin/support 0% |

## Mixed: no single employer (11 sites, 69,619 jobs)

| # | Jobs | City | Likely employer | Second | Note | Top sectors |
|---|---|---|---|---|---|---|
| 14 | 8,687 | Southfield | Mixed (many employers) |  |  | Admin/support 51%; Professional services 16%; Finance 9% |
| 15 | 8,433 | Southfield | Mixed (many employers) |  |  | Professional services 65%; Finance 10%; Other services 6% |
| 24 | 7,227 | Farmington Hills | Mixed (many employers) |  |  | Professional services 47%; Admin/support 18%; Information 11% |
| 25 | 6,754 | Bingham Farms village | Mixed (many employers) |  |  | Health care 30%; Professional services 26%; Admin/support 12% |
| 26 | 6,684 | Plymouth charter township (Wayne, MI) | Mixed (many employers) |  |  | Professional services 26%; Admin/support 21%; Information 13% |
| 30 | 5,877 | Grand Rapids | Mixed (many employers) |  |  | Public administration 54%; Admin/support 24%; Professional services 13% |
| 31 | 5,826 | Ann Arbor | Mixed (many employers) |  |  | Health care 100%; Finance 0% |
| 35 | 5,293 | Southfield | Mixed (many employers) |  |  | Admin/support 39%; Real estate 17%; Professional services 13% |
| 36 | 5,239 | Ann Arbor charter township (Washtenaw, MI) | Mixed (many employers) |  |  | Health care 49%; Management of companies 24%; Real estate 17% |
| 39 | 4,902 | East Lansing | Mixed (many employers) |  |  | Professional services 34%; Transport/warehousing 22%; Admin/support 11% |
| 42 | 4,697 | Auburn Hills | Mixed (many employers) |  |  | Manufacturing 83%; Professional services 12%; Wholesale 5% |
