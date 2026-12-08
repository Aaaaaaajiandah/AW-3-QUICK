// Natural Earth source codes that differ from the stable keys in the game roster.
export const boardIds = { KOS: 'XKX', PSX: 'PSE', SAH: 'ESH', SDS: 'SSD' };

export const disputed = new Set(['CYN', 'ESH', 'FLK', 'ISR', 'KAS', 'PSE', 'SOL', 'TWN', 'XKX']);

// Board connections for enclaves, borders split by another feature, and map seams.
export const addedLand = [
  ['AND', 'ESP'], ['AND', 'FRA'], ['AUT', 'LIE'], ['CHE', 'LIE'], ['ESP', 'MAR'],
  ['FRA', 'MCO'], ['ITA', 'SMR'], ['ITA', 'VAT'], ['MYS', 'SGP'], ['DJI', 'SOM'], ['ETH', 'SOM'],
  ['UKR', 'RUS'], ['ALB', 'XKX'], ['MKD', 'XKX'], ['MNE', 'XKX'], ['SRB', 'XKX'],
  ['EGY', 'PSE'], ['ISR', 'PSE'], ['JOR', 'PSE'], ['ESH', 'DZA'], ['ESH', 'MAR'], ['ESH', 'MRT'],
];

// Island access and a small number of intercontinental transport links for World.
export const seaLinks = [
  ['ATG', 'KNA'], ['ATG', 'DMA'], ['AUS', 'IDN'], ['AUS', 'NZL'], ['AUS', 'PNG'],
  ['BHR', 'SAU'], ['BHS', 'CUB'], ['BHS', 'USA'], ['BRB', 'LCA'], ['BRB', 'VCT'],
  ['CAN', 'ISL'], ['CHL', 'COK'], ['CHN', 'TWN'], ['COK', 'NIU'], ['COM', 'MDG'], ['COM', 'MOZ'],
  ['CPV', 'SEN'], ['CUB', 'HTI'], ['CUB', 'JAM'], ['CUB', 'MEX'], ['CYP', 'GRC'], ['CYP', 'TUR'],
  ['DMA', 'LCA'], ['DOM', 'KNA'], ['DNK', 'SWE'], ['ESP', 'MAR'], ['EST', 'FIN'],
  ['FJI', 'TON'], ['FJI', 'TUV'], ['FJI', 'VUT'], ['FRA', 'GBR'], ['FSM', 'MHL'], ['FSM', 'PLW'],
  ['GBR', 'IRL'], ['GBR', 'ISL'], ['GBR', 'NOR'], ['GRD', 'TTO'], ['GRD', 'VCT'],
  ['IDN', 'PLW'], ['IDN', 'SGP'], ['IND', 'LKA'], ['IND', 'MDV'], ['ITA', 'MLT'], ['ITA', 'TUN'],
  ['JAM', 'HTI'], ['JPN', 'KOR'], ['JPN', 'PHL'], ['KIR', 'MHL'], ['KIR', 'NRU'], ['KIR', 'TUV'],
  ['LCA', 'VCT'], ['MDG', 'MUS'], ['MDG', 'SYC'], ['MDV', 'SYC'], ['NIU', 'TON'],
  ['NRU', 'SLB'], ['NZL', 'TON'], ['OMN', 'PAK'], ['PHL', 'TWN'], ['PHL', 'VNM'], ['PHL', 'IDN'],
  ['PNG', 'SLB'], ['RUS', 'USA'], ['SLB', 'VUT'], ['STP', 'GAB'], ['TON', 'WSM'], ['TTO', 'VEN'],
  ['TUV', 'WSM'], ['YEM', 'DJI'],
];
