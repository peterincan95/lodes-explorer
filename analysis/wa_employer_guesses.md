# Washington employer guesses (pilot)

Sites with 2,000+ jobs in the 2024 LODES workplace table: 165 sites (175 blocks, 851,275 jobs).
Guesses come from the LODES profile (sector mix, public share, share at 500+ firms, pay) and the block's location only, with no web lookups.
Built by `scripts/employer_sites.py`; full evidence per site in `wa_employer_guesses.csv`.

## High confidence (49 sites, 378,318 jobs)

| # | Jobs | City | Likely employer | Second | Basis |
|---|---|---|---|---|---|
| 1 | 66,174 | Redmond | Microsoft (Redmond campus) |  | 97% information, one big old firm, Microsoft's main campus location |
| 2 | 46,707 | Seattle | Amazon (South Lake Union HQ) |  | 93% management of companies at one big firm in South Lake Union |
| 3 | 31,926 | Everett | Boeing (Everett factory) |  | 98% manufacturing at Paine Field |
| 4 | 26,967 | Seattle | University of Washington |  | 100% public education at the Seattle campus |
| 8 | 11,784 | Renton | Boeing (Renton factory) |  | 100% manufacturing at the 737 plant site |
| 11 | 10,837 | Seattle | City of Seattle | Seattle City Light | 94% public, public administration and utilities at City Hall and the Municipal Tower |
| 14 | 9,495 | Seattle | Seattle Children's Hospital |  | 100% health care, private, at Children's Laurelhurst campus |
| 15 | 9,036 | Seattle | Swedish Medical Center (First Hill) |  | 99% health care, private, at Swedish's First Hill campus |
| 16 | 8,962 | Olympia | State of Washington (Capitol campus) |  | 99% public administration at the Capitol |
| 18 | 8,493 | Seattle | Harborview Medical Center (UW Medicine) |  | 98% health care, 94% public, on Harborview's site |
| 19 | 8,235 | Issaquah | Costco (headquarters) |  | 96% management of companies in Issaquah at Costco's HQ |
| 24 | 6,469 | Spokane | Providence Sacred Heart Medical Center |  | 100% health care at Sacred Heart's site |
| 28 | 6,131 | Kirkland | EvergreenHealth Medical Center |  | 99% health care, 90% public (a public hospital district) |
| 33 | 5,967 | Pullman | Washington State University |  | 98% public education in Pullman |
| 34 | 5,880 | Seattle | Fred Hutchinson Cancer Center |  | Professional (research) and health care at the Fred Hutch campus |
| 35 | 5,869 | Seattle | Starbucks (headquarters) |  | 84% management of companies in SoDo at the Starbucks Center |
| 38 | 5,364 | Seattle | Boeing (Boeing Field) |  | 97% manufacturing beside Boeing Field |
| 40 | 5,292 | Everett | Providence Regional Medical Center Everett |  | 98% health care at the Colby campus |
| 41 | 5,278 | Bellingham | PeaceHealth St. Joseph Medical Center |  | 97% health care, Bellingham's main hospital |
| 42 | 5,213 | Richland | Kadlec Regional Medical Center |  | 83% health care at Kadlec in Richland |
| 45 | 4,979 | Renton | Valley Medical Center (UW Medicine) |  | 100% health care, 91% public (a hospital district) |
| 49 | 4,757 | Tacoma | MultiCare Tacoma General Hospital |  | 91% health care at Tacoma General |
| 56 | 4,356 | Vancouver | PeaceHealth Southwest Medical Center |  | 97% health care at Vancouver's main hospital |
| 58 | 4,334 | Tacoma | St. Joseph Medical Center (Virginia Mason Franciscan) |  | 100% health care at St. Joseph's in Tacoma |
| 63 | 4,185 | Seattle | VA Puget Sound (Seattle VA Medical Center) |  | 93% health care, 88% public (federal) on Beacon Hill |
| 64 | 4,151 | Bellevue | T-Mobile (headquarters) |  | 95% information at T-Mobile's Factoria HQ |
| 67 | 3,886 | Seattle | Virginia Mason Medical Center |  | 100% health care at Virginia Mason's First Hill campus |
| 73 | 3,592 | Everett | Snohomish County |  | 99% public administration at the county campus in Everett |
| 74 | 3,561 | Bellevue | Overlake Medical Center |  | 99% health care at Overlake in Bellevue |
| 75 | 3,555 | Olympia | State of Washington |  | 91% public administration by the Capitol |
| 79 | 3,428 | Seattle | Expedia Group (Interbay campus) |  | 96% information, very high pay, at Expedia's waterfront campus |
| 89 | 3,184 | Olympia | Providence St. Peter Hospital |  | 99% health care at St. Peter in Olympia |
| 93 | 3,078 | Puyallup | MultiCare Good Samaritan Hospital |  | 99% health care at Good Samaritan in Puyallup |
| 94 | 3,049 | Wenatchee | Confluence Health (Central Washington Hospital) |  | 90% health care, Wenatchee's main hospital |
| 98 | 2,928 | Pullman | Schweitzer Engineering Laboratories |  | 93% manufacturing, high pay, in Pullman where SEL is based |
| 111 | 2,617 | Mount Vista CDP | Legacy Salmon Creek Medical Center |  | 99% health care at Salmon Creek |
| 117 | 2,578 | Lakewood | VA American Lake Medical Center |  | 100% health care, 94% public (federal) at American Lake |
| 118 | 2,577 | Yakima | Virginia Mason Memorial Hospital (Yakima) |  | 100% health care, Yakima's main hospital |
| 122 | 2,410 | Seattle | Seattle University |  | 78% private education at Seattle U's campus |
| 137 | 2,216 | Spokane | Providence Holy Family Hospital |  | 100% health care at Holy Family |
| 141 | 2,167 | Seattle | UW Medicine Northwest Hospital |  | 97% health care, 90% public, at Northwest Hospital |
| 143 | 2,133 | Airway Heights | Northern Quest Resort & Casino (Kalispel Tribe) |  | 90% arts and recreation, tribal (public), in Airway Heights |
| 144 | 2,132 | Fife | Emerald Queen Casino (Puyallup Tribe) |  | 100% arts and recreation, tribal (public), in Fife |
| 145 | 2,128 | Spokane | Gonzaga University |  | 86% private education at Gonzaga |
| 151 | 2,097 | Spokane | MultiCare Deaconess Hospital |  | 99% health care at Deaconess |
| 155 | 2,068 | Tulalip Reservation CCD (Snohomish) | Tulalip Resort Casino (Tulalip Tribes) |  | 99% arts and recreation, tribal (public) |
| 158 | 2,055 | Camas | Fisher Investments |  | 100% finance in Camas at Fisher's campus |
| 162 | 2,024 | Mount Vernon | Skagit Regional Health |  | 99% health care, 87% public (a hospital district) |
| 164 | 2,014 | Bellingham | Western Washington University |  | 100% public education at WWU |

## Medium confidence (56 sites, 235,254 jobs)

| # | Jobs | City | Likely employer | Second | Basis |
|---|---|---|---|---|---|
| 6 | 15,986 | SeaTac | Alaska Airlines | Delta Air Lines | 91% transportation at the Sea-Tac terminal; Alaska is the hub carrier |
| 9 | 11,651 | Bellevue | Amazon (Bellevue offices) |  | Downtown Bellevue, mostly management of companies at big firms, as Amazon's HQ block is |
| 10 | 10,883 | SeaTac | Alaska Airlines (headquarters and operations) | Horizon Air | 97% transportation, south of the terminal by Alaska's headquarters |
| 17 | 8,573 | Seattle | King County (Metro Transit) | Sound Transit | Transportation and 42% public, by King Street Center and Union Station |
| 20 | 7,678 | Seattle | Seattle Public Schools |  | 100% public education reported at one block by Seattle Center, likely the district's registered address, not a school |
| 23 | 6,531 | Seattle | Amazon (Denny Triangle towers) |  | 91% information, very high pay, among Amazon's Denny Triangle buildings (likely AWS) |
| 26 | 6,314 | Bellevue | Meta (Spring District) |  | 87% information, high pay, in the Spring District where Meta leases offices |
| 27 | 6,279 | Kirkland | Google (Kirkland campus) |  | 96% information, very high pay, at Google's Kirkland Urban site |
| 29 | 6,094 | Kent | Blue Origin (Kent headquarters) |  | 93% manufacturing, high pay, at Blue Origin's Kent site; the young firm age is odd for a company founded in 2000 |
| 31 | 5,995 | Auburn | Boeing (Auburn fabrication) |  | 72% manufacturing, 25% transportation, at Boeing's Auburn plant |
| 44 | 5,116 | Redmond | Lake Washington School District |  | 98% public education at one block, near the district's offices |
| 46 | 4,941 | Bellevue | Bellevue School District |  | 77% public education by the district's offices |
| 47 | 4,909 | Tacoma | Tacoma Public Schools |  | 100% public education at the district's central offices |
| 50 | 4,712 | Spokane CCD (Spokane) | Amazon (fulfilment centre) |  | 99% transportation and warehousing, big firm, west of Spokane by the airport |
| 53 | 4,572 | Spokane | Spokane Public Schools |  | 100% public education at the district's offices |
| 54 | 4,475 | Tacoma | City of Tacoma | Pierce County | 100% public administration by the municipal and County-City buildings |
| 55 | 4,463 | Seattle | Catholic Archdiocese of Seattle |  | 100% 'other services' (religious organisations) on First Hill by the Archdiocese's offices |
| 59 | 4,316 | Vancouver | Vancouver Public Schools |  | 99% public education at the district's offices |
| 61 | 4,247 | Federal Way | Federal Way Public Schools |  | 90% public education at the district's offices |
| 62 | 4,206 | Tacoma | MultiCare Allenmore Hospital |  | 83% health care in Tacoma's Allenmore area |
| 65 | 4,040 | Puyallup | Puyallup School District |  | 100% public education at the district's offices |
| 69 | 3,796 | Kent | Kent School District |  | 99% public education at the district's offices |
| 70 | 3,672 | Tukwila | Boeing (East Marginal Way) |  | 99% manufacturing along Boeing's Duwamish sites |
| 71 | 3,618 | Kennewick | Kennewick School District |  | 96% public education at the district's offices |
| 72 | 3,598 | Tacoma | Tacoma Public Utilities | City of Tacoma | 88% public administration at Tacoma Public Utilities' site |
| 76 | 3,485 | Lacey | North Thurston Public Schools | Saint Martin's University | 83% education, mostly public, in Lacey |
| 77 | 3,484 | Spanaway CDP | Bethel School District |  | 99% public education at the district's offices in Spanaway |
| 78 | 3,471 | Tumwater | Washington Dept. of Labor & Industries |  | 99% public administration at L&I's Tumwater headquarters |
| 82 | 3,387 | Bothell | Northshore School District | UW Bothell | 100% public education in Bothell |
| 83 | 3,382 | Bellevue | T-Mobile |  | Management and information in Factoria next to T-Mobile's HQ |
| 84 | 3,361 | Vancouver | Evergreen Public Schools |  | 99% public education at the district's offices |
| 88 | 3,228 | Lynnwood | Edmonds School District |  | 95% public education at the district's offices in Lynnwood |
| 90 | 3,173 | Liberty Lake | Central Valley School District | Itron | 59% public education plus 22% manufacturing in Liberty Lake, where Itron is based |
| 91 | 3,116 | Richland | Hanford cleanup contractor |  | 94% admin and waste services with high pay in north Richland, the Hanford contractors' base |
| 96 | 2,972 | Bellingham | Bellingham Public Schools |  | 83% education, mostly public, near the district's offices |
| 99 | 2,899 | Issaquah | Issaquah School District |  | 91% public education at the district's offices |
| 100 | 2,840 | Burien | Highline Public Schools |  | 96% public education at the district's offices in Burien |
| 102 | 2,817 | Seattle | Seattle City Light |  | 54% utilities, mostly public, downtown |
| 103 | 2,801 | Tumwater | State of Washington (Tumwater agencies) |  | 99% public administration in Tumwater |
| 104 | 2,791 | Vancouver | PeaceHealth (system office) |  | 74% management of companies in east Vancouver where PeaceHealth's headquarters is |
| 105 | 2,699 | Auburn | Auburn School District |  | 97% public education at the district's offices |
| 110 | 2,618 | Seattle | Expeditors International (headquarters) |  | 65% transportation (freight forwarding) downtown, by Expeditors' HQ |
| 114 | 2,605 | Pasco | Pasco School District |  | 99% public education at the district's offices |
| 115 | 2,603 | Tukwila | BECU (headquarters) |  | 51% finance in Tukwila at the credit union's headquarters |
| 116 | 2,596 | Renton | Renton School District |  | 92% public education at the district's offices |
| 119 | 2,523 | Federal Way | St. Francis Hospital (Virginia Mason Franciscan) |  | 80% health care in Federal Way |
| 120 | 2,517 | Seattle | Nordstrom (flagship store) |  | 66% retail in the downtown retail core |
| 125 | 2,349 | Yakima | Yakima School District |  | 100% public education at the district's offices |
| 134 | 2,238 | Everett | Mukilteo School District |  | 99% public education at the district's offices |
| 140 | 2,167 | Brush Prairie CDP | Battle Ground Public Schools |  | 100% public education at the district's offices |
| 147 | 2,116 | Silverdale CDP | Central Kitsap School District |  | 99% public education at the district's offices in Silverdale |
| 149 | 2,110 | Auburn | Muckleshoot Casino and Muckleshoot Tribe |  | 100% arts and recreation, tribal (public), in Auburn |
| 153 | 2,079 | Seattle | Port of Seattle (Pier 69 headquarters) |  | 97% transportation, 84% public, at Pier 69 |
| 154 | 2,069 | Marysville | Marysville School District |  | 85% public education at the district's offices |
| 157 | 2,056 | Vancouver | VA Portland Health Care System (Vancouver campus) |  | 99% health care, mostly public (federal), in Vancouver |
| 161 | 2,037 | Seattle | Nordstrom (headquarters) |  | 87% management of companies downtown by Nordstrom's HQ |

## Low confidence (22 sites, 70,147 jobs)

| # | Jobs | City | Likely employer | Second | Basis |
|---|---|---|---|---|---|
| 21 | 7,200 | Everett | Home care agency (unidentified) |  | Health care with mostly low pay and admin support: caregivers reported at an agency office |
| 25 | 6,350 | Lacey | Home care agency (unidentified) |  | 6,350 health care jobs with mostly low pay at one office: caregivers reported centrally |
| 30 | 6,056 | Bellevue | PACCAR (headquarters) |  | Downtown Bellevue block with information, finance and wholesale; PACCAR's HQ is here but so are other firms |
| 43 | 5,186 | Richland | Pacific Northwest National Laboratory (Battelle) | Hanford contractor | 100% professional services, high pay; PNNL is the likely employer but its main campus is further north |
| 52 | 4,586 | Seattle | Unknown (likely an address artefact) |  | 99% information with very high pay in a residential part of the Central District, so probably a firm's registered address |
| 68 | 3,804 | Yakima | Orchard or farm labour contractor (unidentified) |  | 100% agriculture with low pay in Yakima: seasonal workers reported at one office |
| 97 | 2,930 | Seattle | Government office (unidentified) |  | 83% public administration in Belltown, no clear agency |
| 108 | 2,630 | Spokane Valley | Amazon (fulfilment centre) |  | 74% transportation and warehousing in Spokane Valley |
| 109 | 2,619 | SeaTac | Port of Seattle (Sea-Tac Airport) |  | 81% transportation, 60% public, at the airport's north end |
| 121 | 2,446 | Spokane | Government office (unidentified) |  | 94% public administration in northwest Spokane |
| 124 | 2,390 | Renton | Home care agency (unidentified) |  | 94% health care with very low pay in Renton: caregivers reported at an office |
| 128 | 2,337 | Tacoma | Government office (unidentified) |  | 100% public administration in Tacoma |
| 130 | 2,287 | Tacoma | MultiCare (shared services) |  | 95% admin and support beside Tacoma General |
| 132 | 2,255 | Seattle | Google (South Lake Union) | Amazon | 77% information in west South Lake Union |
| 133 | 2,248 | Tacoma | Home care or clinic network (unidentified) |  | 100% health care with low pay in Tacoma |
| 136 | 2,217 | Seattle |  |  | 91% transportation with very low pay at Interbay: possibly a delivery or bus contractor |
| 138 | 2,214 | Redmond | Microsoft (affiliate or contractor) |  | 99% professional services, high pay, beside Microsoft's campus |
| 146 | 2,119 | Wenatchee | Fruit packer (Stemilt Growers likely) |  | 95% agriculture in Wenatchee's warehouse district |
| 150 | 2,101 | Renton |  |  | 90% health care with high pay in Renton, unclear which system |
| 152 | 2,085 | Tacoma |  |  | Admin and food service with very low pay in Tacoma's tideflats |
| 156 | 2,067 | Seattle | Construction contractor (unidentified) |  | 97% construction with high pay in Georgetown: crews reported at a yard |
| 163 | 2,020 | Bremerton | St. Michael Medical Center (Virginia Mason Franciscan) |  | 99% health care in Bremerton |

## Mixed: no single employer (38 sites, 167,556 jobs)

| # | Jobs | City | Likely employer | Second | Basis |
|---|---|---|---|---|---|
| 5 | 20,645 | Seattle | Mixed (many employers) |  | Downtown Seattle tower block: admin, management and professional jobs from many firms |
| 7 | 12,501 | Seattle | Mixed (many employers) |  | Downtown Seattle office core, 70% professional services (law, accounting, consulting) |
| 12 | 10,395 | Seattle | Mixed (many employers) |  | Downtown Seattle office blocks, mixed professional and finance |
| 13 | 9,662 | Seattle | Mixed (many employers) |  | Downtown Seattle financial district, 43% finance across several firms |
| 22 | 7,091 | Seattle | Mixed (many employers) |  | Downtown Seattle offices, information and professional services |
| 32 | 5,986 | Bellevue | Mixed (many employers) |  | Downtown Bellevue offices, mostly admin and professional |
| 36 | 5,730 | Redmond | Mixed (many employers) |  | Redmond's Willows Road business parks: manufacturing and tech |
| 37 | 5,446 | Bellevue | Mixed (many employers) |  | Downtown Bellevue offices, 72% admin and support |
| 39 | 5,300 | Bellevue | Mixed (many employers) |  | Downtown Bellevue offices, professional and information |
| 48 | 4,874 | Seattle | Mixed (many employers) |  | Downtown Seattle offices with health care, professional and information |
| 51 | 4,626 | Bothell | Mixed (many employers) |  | Canyon Park business park: professional, manufacturing and finance |
| 57 | 4,340 | Tacoma | Tacoma Mall retailers |  | Retail and food at the Tacoma Mall |
| 60 | 4,307 | Bellevue | Bellevue Square retailers | Nordstrom | 73% retail at Bellevue Square |
| 66 | 3,987 | SeaTac | Sea-Tac Airport service contractors |  | Admin, construction and food service beside the airport |
| 80 | 3,420 | Redmond | Mixed (many employers) |  | Southeast Redmond industrial area: transportation and manufacturing |
| 81 | 3,401 | Bellevue | Mixed (many employers) |  | Downtown Bellevue offices, mostly management of companies |
| 85 | 3,336 | Kirkland | Mixed (many employers) |  | Kirkland offices, mixed professional and information |
| 86 | 3,330 | Tumwater | Mixed (many employers) |  | Tumwater offices, private admin and professional |
| 87 | 3,309 | Tukwila | Westfield Southcenter retailers |  | Retail and food at Southcenter mall |
| 92 | 3,084 | Seattle | University Village retailers |  | Retail and food at University Village |
| 95 | 3,010 | Olympia | Mixed (many employers) |  | Downtown Olympia, mixed |
| 101 | 2,821 | Bellevue | Mixed (many employers) |  | Bellevue offices, mostly admin and support |
| 106 | 2,650 | Seattle | Seattle Center venues | Climate Pledge Arena | Arts, recreation and food at Seattle Center |
| 107 | 2,633 | Tukwila | Mixed (many employers) |  | Tukwila: health care and transportation, unclear |
| 112 | 2,608 | Sumner | Mixed (many employers) |  | Sumner warehouses: transportation, manufacturing and staffing |
| 113 | 2,606 | Vancouver | Mixed (many employers) |  | Columbia Tech Center, Vancouver: mixed |
| 123 | 2,392 | Tukwila | Mixed (many employers) |  | Tukwila: retail, admin and construction |
| 126 | 2,346 | Kent | Mixed (many employers) |  | Kent Valley warehouses, 85% transportation |
| 127 | 2,344 | Spokane Valley | Mixed (many employers) |  | Spokane Valley industrial area |
| 129 | 2,326 | Bellevue | Mixed (many employers) |  | Bellevue, mixed wholesale, transportation and management |
| 131 | 2,277 | Bellevue | Mixed (many employers) |  | Downtown Bellevue, food, management and professional |
| 135 | 2,229 | Kent | Mixed (many employers) |  | Kent industrial: manufacturing and transportation |
| 139 | 2,183 | Seattle | Mixed (many employers) |  | Belltown and Pike Place: professional and manufacturing |
| 142 | 2,143 | Kent | Mixed (many employers) |  | Kent Valley, 71% wholesale |
| 148 | 2,115 | Sumner | Mixed (many employers) |  | Sumner warehouses |
| 159 | 2,054 | Kent | Mixed (many employers) |  | Kent industrial: manufacturing and wholesale |
| 160 | 2,044 | Fife | Mixed (many employers) |  | Fife: wholesale and transportation |
| 165 | 2,005 | Vancouver | Mixed (many employers) |  | Port of Vancouver industrial area |
