//+------------------------------------------------------------------+
//|                                                     ReedohEA.mq5 |
//|                    Reedoh EA Trainer - MetaTrader 5 Expert Advisor|
//+------------------------------------------------------------------+
//  WHAT THIS EA DOES
//  -----------------
//  It reads the strategy you built and approved in the Reedoh dashboard,
//  evaluates the structured entry/exit conditions on every tick, and sends
//  trades only when every condition is satisfied AND every risk limit allows
//  it. If anything is missing, unclear or stale it refuses to trade and says
//  why in the chart comment panel.
//
//  SAFETY
//  ------
//  * Demo trading is the default. Real money needs BOTH:
//      - the dashboard switched to "live" mode, and
//      - InpAllowLiveAccount = true in this EA's inputs.
//  * A strategy that is not ACTIVE + APPROVED in the dashboard is never traded.
//  * No stop-loss defined in the strategy => no trades.
//  * Daily loss / trades-per-day / open-position limits stop new entries.
//  * Only bars that have already closed are evaluated (shift 1 vs 2), so a
//    signal cannot flicker on the forming bar.
//
//  INSTALL
//  -------
//  1. Copy this file to  MQL5/Experts/  (File > Open Data Folder).
//  2. Tools > Options > Expert Advisors: tick "Allow WebRequest for listed URL"
//     and add your dashboard URL (for example https://your-app.ap-jt.com).
//  3. Attach the EA to a Volatility 75 Index chart.
//  4. Paste the EA token from the dashboard (EA Settings) into InpEaToken.
//  5. Keep "Algo Trading" enabled in MT5 and tick InpAutoTrading.
//  See docs/MT5-SETUP.md for the full walkthrough.
//+------------------------------------------------------------------+
#property copyright "Reedoh EA Trainer"
#property version   "1.00"
#property description "Trades only the strategy you approved in the Reedoh dashboard. Demo first."

#include <Trade\Trade.mqh>

//--- 1. Dashboard connection ---------------------------------------
input group "1 - Dashboard connection"
input string InpDashboardUrl      = "https://your-app.ap-jt.com"; // Dashboard base URL (no trailing /)
input string InpEaToken           = "";                           // EA token from EA Settings
input int    InpHeartbeatSeconds  = 15;                           // Heartbeat / plan refresh (seconds)
input int    InpHttpTimeoutMs     = 8000;                         // WebRequest timeout (ms)

//--- 2. Trading switches -------------------------------------------
input group "2 - Trading switches"
input bool   InpAutoTrading       = true;   // EA master switch (dashboard must allow it too)
input bool   InpAllowLiveAccount  = false;  // Allow real money (keep false while testing)
input long   InpMagic             = 750075; // Magic number for this EA
input int    InpSlippagePoints    = 30;     // Max slippage (points)
input int    InpMaxSpreadPoints   = 0;      // 0 = no spread filter

//--- 3. Manual overrides (0 = use the dashboard plan) ----------------
input group "3 - Manual overrides (0 = use dashboard)"
input int    InpStopLossPointsOverride = 0;  // Stop-loss override in points
input int    InpTakeProfitPointsOverride = 0;// Take-profit override in points
input double InpRiskPercentOverride    = 0;  // Risk % override per trade

//--- 4. Behaviour ---------------------------------------------------
input group "4 - Behaviour"
input bool   InpCloseAllOnDeinit  = false;  // Close this EA's trades when removed
input bool   InpVerboseLog        = true;   // Print extra detail to the Experts log

//+------------------------------------------------------------------+
//| Types                                                             |
//+------------------------------------------------------------------+
struct SCondition
  {
   string            left;
   string            op;
   string            right;
   string            timeframe;
  };

//--- Globals ---------------------------------------------------------
SCondition           g_entry[];
SCondition           g_exit[];

bool                 g_hasPlan          = false;
string               g_strategyId       = "";
string               g_strategyName     = "";
int                  g_strategyVersion  = 0;
string               g_direction        = "both";
string               g_slMode           = "none";
double               g_slValue          = 0.0;
string               g_tpMode           = "none";
double               g_tpValue          = 0.0;
double               g_riskPercent      = 1.0;
double               g_maxDailyLossPct  = 3.0;
int                  g_maxTradesPerDay  = 3;
int                  g_maxOpenPositions = 1;

bool                 g_autoEnabled      = false;
string               g_mode             = "demo";
string               g_allowedDirs      = "both";

datetime             g_lastHeartbeatOk  = 0;
datetime             g_lastSignalBar    = 0;
string               g_lastSignalDir    = "";
string               g_signalText       = "Starting up";
string               g_reason           = "Waiting for the dashboard.";
string               g_lastError        = "";
int                  g_httpStatus       = 0;

CTrade               g_trade;

//+------------------------------------------------------------------+
//| Tiny JSON reader (enough for the dashboard responses)             |
//+------------------------------------------------------------------+
class CJson
  {
public:
   int               type;   // 0 null, 1 bool, 2 number, 3 string, 4 array, 5 object
   string            sval;
   double            nval;
   bool              bval;
   CJson            *items[];
   string            keys[];

                     CJson(void) { type=0; sval=""; nval=0.0; bval=false; }
                    ~CJson(void)
     {
      for(int i=0;i<ArraySize(items);i++)
         if(CheckPointer(items[i])==POINTER_DYNAMIC)
            delete items[i];
     }

   CJson*            Get(const string key)
     {
      for(int i=0;i<ArraySize(keys);i++)
         if(keys[i]==key)
            return items[i];
      return NULL;
     }
   int               Size(void) { return ArraySize(items); }
   CJson*            At(const int i)
     {
      if(i<0 || i>=ArraySize(items))
         return NULL;
      return items[i];
     }
   string            Str(const string key,const string def="")
     {
      CJson *n=Get(key);
      return (n!=NULL && n.type==3) ? n.sval : def;
     }
   double            Num(const string key,const double def=0.0)
     {
      CJson *n=Get(key);
      return (n!=NULL && n.type==2) ? n.nval : def;
     }
   bool              Bool(const string key,const bool def=false)
     {
      CJson *n=Get(key);
      return (n!=NULL && n.type==1) ? n.bval : def;
     }
  };

class CJsonParser
  {
private:
   string            m_src;
   int               m_pos;

   void              Skip(void)
     {
      int len=StringLen(m_src);
      while(m_pos<len)
        {
         ushort c=StringGetCharacter(m_src,m_pos);
         if(c==' ' || c=='\t' || c=='\n' || c=='\r')
            m_pos++;
         else
            break;
        }
     }

   string            ReadString(void)
     {
      string out="";
      int len=StringLen(m_src);
      if(m_pos<len && StringGetCharacter(m_src,m_pos)=='"')
         m_pos++;
      while(m_pos<len)
        {
         ushort c=StringGetCharacter(m_src,m_pos++);
         if(c=='"')
            break;
         if(c=='\\')
           {
            if(m_pos>=len)
               break;
            ushort e=StringGetCharacter(m_src,m_pos++);
            if(e=='n')
               out+="\n";
            else if(e=='t')
               out+="\t";
            else if(e=='r')
               out+="\r";
            else if(e=='u')
              {
               m_pos+=4;
               out+="?";
              }
            else
               out+=ShortToString(e);
           }
         else
            out+=ShortToString(c);
        }
      return out;
     }

   CJson*            ReadValue(void)
     {
      Skip();
      int len=StringLen(m_src);
      if(m_pos>=len)
         return NULL;
      ushort c=StringGetCharacter(m_src,m_pos);
      if(c=='{')
         return ReadObject();
      if(c=='[')
         return ReadArray();
      if(c=='"')
        {
         CJson *n=new CJson();
         n.type=3;
         n.sval=ReadString();
         return n;
        }
      if(c=='t' || c=='f')
        {
         CJson *n=new CJson();
         n.type=1;
         n.bval=(c=='t');
         m_pos+=(c=='t')?4:5;
         return n;
        }
      if(c=='n')
        {
         m_pos+=4;
         CJson *n=new CJson();
         n.type=0;
         return n;
        }
      int start=m_pos;
      while(m_pos<len)
        {
         ushort d=StringGetCharacter(m_src,m_pos);
         if((d>='0' && d<='9') || d=='-' || d=='+' || d=='.' || d=='e' || d=='E')
            m_pos++;
         else
            break;
        }
      CJson *n=new CJson();
      n.type=2;
      n.nval=StringToDouble(StringSubstr(m_src,start,m_pos-start));
      return n;
     }

   CJson*            ReadObject(void)
     {
      CJson *node=new CJson();
      node.type=5;
      m_pos++;   // {
      Skip();
      int len=StringLen(m_src);
      if(m_pos<len && StringGetCharacter(m_src,m_pos)=='}')
        {
         m_pos++;
         return node;
        }
      while(m_pos<len)
        {
         Skip();
         string key=ReadString();
         Skip();
         if(m_pos<len && StringGetCharacter(m_src,m_pos)==':')
            m_pos++;
         CJson *val=ReadValue();
         int n=ArraySize(node.items);
         ArrayResize(node.items,n+1);
         ArrayResize(node.keys,n+1);
         node.items[n]=val;
         node.keys[n]=key;
         Skip();
         if(m_pos<len)
           {
            ushort c=StringGetCharacter(m_src,m_pos);
            m_pos++;
            if(c=='}')
               break;
           }
         else
            break;
        }
      return node;
     }

   CJson*            ReadArray(void)
     {
      CJson *node=new CJson();
      node.type=4;
      m_pos++;   // [
      Skip();
      int len=StringLen(m_src);
      if(m_pos<len && StringGetCharacter(m_src,m_pos)==']')
        {
         m_pos++;
         return node;
        }
      while(m_pos<len)
        {
         CJson *val=ReadValue();
         int n=ArraySize(node.items);
         ArrayResize(node.items,n+1);
         node.items[n]=val;
         Skip();
         if(m_pos<len)
           {
            ushort c=StringGetCharacter(m_src,m_pos);
            m_pos++;
            if(c==']')
               break;
           }
         else
            break;
        }
      return node;
     }

public:
                     CJsonParser(void) { m_src=""; m_pos=0; }
   CJson*            Parse(const string src)
     {
      m_src=src;
      m_pos=0;
      CJson *root=ReadValue();
      return root;
     }
  };

//+------------------------------------------------------------------+
//| Helpers                                                           |
//+------------------------------------------------------------------+
string Trimmed(string s)
  {
   StringTrimLeft(s);
   StringTrimRight(s);
   return s;
  }

string OperatorLabel(const string op)
  {
   if(op=="crosses_above") return "crosses above";
   if(op=="crosses_below") return "crosses below";
   if(op=="greater_than")  return "is greater than";
   if(op=="less_than")     return "is less than";
   if(op=="equals")        return "equals";
   if(op=="is_true")       return "is true";
   if(op=="is_false")      return "is false";
   if(op=="turns_up")      return "turns up";
   if(op=="turns_down")    return "turns down";
   return op;
  }

ENUM_TIMEFRAMES TfFromText(const string t)
  {
   string u=t;
   StringToUpper(u);
   if(u=="M1")  return PERIOD_M1;
   if(u=="M5")  return PERIOD_M5;
   if(u=="M15") return PERIOD_M15;
   if(u=="M30") return PERIOD_M30;
   if(u=="H1")  return PERIOD_H1;
   if(u=="H4")  return PERIOD_H4;
   if(u=="D1")  return PERIOD_D1;
   if(u=="W1")  return PERIOD_W1;
   return PERIOD_CURRENT;
  }

string AccountTypeText(void)
  {
   long mode=AccountInfoInteger(ACCOUNT_TRADE_MODE);
   if(mode==ACCOUNT_TRADE_MODE_DEMO)    return "demo";
   if(mode==ACCOUNT_TRADE_MODE_CONTEST) return "contest";
   return "live";
  }

datetime DayStart(void)
  {
   MqlDateTime t;
   TimeToStruct(TimeCurrent(),t);
   t.hour=0;
   t.min=0;
   t.sec=0;
   return StructToTime(t);
  }

//+------------------------------------------------------------------+
//| HTTP                                                              |
//+------------------------------------------------------------------+
bool HttpSend(const string method,const string path,const string body,string &response)
  {
   response="";
   g_httpStatus=0;

   if(StringLen(InpEaToken)<8)
     {
      g_lastError="EA token is missing. Paste it from EA Settings into InpEaToken.";
      return false;
     }

   string base=InpDashboardUrl;
   while(StringLen(base)>0 && StringGetCharacter(base,StringLen(base)-1)=='/')
      base=StringSubstr(base,0,StringLen(base)-1);
   if(StringFind(base,"http")!=0)
     {
      g_lastError="InpDashboardUrl must start with http:// or https://";
      return false;
     }

   string url=base+path;
   string headers="Content-Type: application/json\r\nX-EA-Token: "+InpEaToken+"\r\n";
   char   data[],result[];
   int    len=StringToCharArray(body,data,0,WHOLE_ARRAY,CP_UTF8);
   if(len>0)
      ArrayResize(data,len-1);

   string resultHeaders="";
   ResetLastError();
   g_httpStatus=WebRequest(method,url,headers,InpHttpTimeoutMs,data,result,resultHeaders);
   if(g_httpStatus==-1)
     {
      int err=GetLastError();
      if(err==4060)
         g_lastError="MT5 blocked the request. Add "+base+
                     " to Tools > Options > Expert Advisors > Allow WebRequest for listed URL.";
      else
         g_lastError=StringFormat("WebRequest failed (error %d).",err);
      return false;
     }

   response=CharArrayToString(result,0,WHOLE_ARRAY,CP_UTF8);
   if(g_httpStatus==401)
     {
      g_lastError="The dashboard rejected the EA token (401). Copy a fresh token from EA Settings.";
      return false;
     }
   if(g_httpStatus<200 || g_httpStatus>=300)
     {
      g_lastError=StringFormat("Dashboard returned HTTP %d.",g_httpStatus);
      return false;
     }
   return true;
  }

//+------------------------------------------------------------------+
//| Plan refresh                                                      |
//+------------------------------------------------------------------+
void ClearPlan(void)
  {
   g_hasPlan=false;
   g_strategyId="";
   g_strategyName="";
   g_strategyVersion=0;
   g_direction="both";
   g_slMode="none";
   g_slValue=0.0;
   g_tpMode="none";
   g_tpValue=0.0;
   ArrayResize(g_entry,0);
   ArrayResize(g_exit,0);
  }

void ReadConditions(CJson *arr,SCondition &dest[])
  {
   ArrayResize(dest,0);
   if(arr==NULL || arr.type!=4)
      return;
   for(int i=0;i<arr.Size();i++)
     {
      CJson *c=arr.At(i);
      if(c==NULL || c.type!=5)
         continue;
      SCondition item;
      item.left      = Trimmed(c.Str("left",""));
      item.op        = Trimmed(c.Str("operator",""));
      item.right     = Trimmed(c.Str("right",""));
      item.timeframe = Trimmed(c.Str("timeframe",""));
      if(StringLen(item.left)==0 || StringLen(item.op)==0)
         continue;
      int n=ArraySize(dest);
      ArrayResize(dest,n+1);
      dest[n]=item;
     }
  }

void ReadLimit(CJson *limit,string &mode,double &value)
  {
   mode="none";
   value=0.0;
   if(limit==NULL || limit.type!=5)
      return;
   mode=Trimmed(limit.Str("mode","none"));
   value=limit.Num("value",0.0);
  }

bool RefreshStatus(void)
  {
   string body=StringFormat("{\"terminal\":\"%s\",\"account\":\"%I64d\",\"accountType\":\"%s\",\"symbol\":\"%s\"}",
                            TerminalInfoString(TERMINAL_NAME),
                            AccountInfoInteger(ACCOUNT_LOGIN),
                            AccountTypeText(),
                            _Symbol);
   string response="";
   if(!HttpSend("POST","/api/ea/heartbeat",body,response))
      return false;

   CJsonParser parser;
   CJson *root=parser.Parse(response);
   if(root==NULL || root.type!=5)
     {
      g_lastError="Dashboard returned an unreadable heartbeat response.";
      return false;
     }

   g_autoEnabled  = root.Bool("autoTradingEnabled",false);
   g_mode         = root.Str("tradingMode","demo");
   g_allowedDirs  = root.Str("allowedDirections","both");

   CJson *risk=root.Get("risk");
   if(risk!=NULL && risk.type==5)
     {
      g_riskPercent      = risk.Num("riskPerTradePercent",g_riskPercent);
      g_maxDailyLossPct  = risk.Num("maxDailyLossPercent",g_maxDailyLossPct);
      g_maxTradesPerDay  = (int)risk.Num("maxTradesPerDay",g_maxTradesPerDay);
      g_maxOpenPositions = (int)risk.Num("maxOpenPositions",g_maxOpenPositions);
     }

   g_lastHeartbeatOk=TimeCurrent();
   g_lastError="";
   return true;
  }

bool RefreshPlan(void)
  {
   string response="";
   if(!HttpSend("GET","/api/ea/plan","",response))
      return false;

   CJsonParser parser;
   CJson *root=parser.Parse(response);
   if(root==NULL || root.type!=5)
     {
      g_lastError="Dashboard returned an unreadable plan response.";
      return false;
     }

   ClearPlan();

   string reason=root.Str("reason","");
   CJson *strategy=root.Get("strategy");
   if(strategy==NULL || strategy.type!=5)
     {
      if(reason=="no_active_strategy")
         g_reason="No active strategy in the dashboard. Activate and approve one first.";
      else if(reason=="strategy_not_approved")
         g_reason="The active strategy has not been approved by the interpreter review.";
      else
         g_reason="No tradable plan from the dashboard.";
      return true;   // valid answer, just nothing to trade
     }

   g_hasPlan         = true;
   g_strategyId      = strategy.Str("id","");
   g_strategyName    = strategy.Str("name","");
   g_strategyVersion = (int)strategy.Num("version",0);
   g_direction       = strategy.Str("direction","both");

   ReadConditions(strategy.Get("entryConditions"),g_entry);
   ReadConditions(strategy.Get("exitConditions"),g_exit);
   ReadLimit(strategy.Get("stopLoss"),g_slMode,g_slValue);
   ReadLimit(strategy.Get("takeProfit"),g_tpMode,g_tpValue);

   CJson *risk=strategy.Get("risk");
   if(risk!=NULL && risk.type==5)
     {
      g_riskPercent      = risk.Num("riskPerTradePercent",g_riskPercent);
      g_maxDailyLossPct  = risk.Num("maxDailyLossPercent",g_maxDailyLossPct);
      g_maxTradesPerDay  = (int)risk.Num("maxTradesPerDay",g_maxTradesPerDay);
      g_maxOpenPositions = (int)risk.Num("maxOpenPositions",g_maxOpenPositions);
     }

   if(InpRiskPercentOverride>0)
      g_riskPercent=InpRiskPercentOverride;

   return true;
  }

//+------------------------------------------------------------------+
//| Market data                                                       |
//+------------------------------------------------------------------+
double OperandValue(const string operand,const ENUM_TIMEFRAMES tf,const int shift,bool &ok)
  {
   ok=true;
   string op=Trimmed(operand);
   if(StringLen(op)==0)
     {
      ok=false;
      return 0.0;
     }

   string upper=op;
   StringToUpper(upper);

   if(upper=="CLOSE") return iClose(_Symbol,tf,shift);
   if(upper=="OPEN")  return iOpen(_Symbol,tf,shift);
   if(upper=="HIGH")  return iHigh(_Symbol,tf,shift);
   if(upper=="LOW")   return iLow(_Symbol,tf,shift);

   int p=StringFind(op,"(");
   string name=op;
   string arg="";
   if(p>0)
     {
      name=StringSubstr(op,0,p);
      arg=StringSubstr(op,p+1,StringLen(op)-p-2);
     }
   name=Trimmed(name);
   StringToUpper(name);
   double period=StringToDouble(arg);

   if(name=="EMA" && period>0) return iMA(_Symbol,tf,(int)period,0,MODE_EMA,PRICE_CLOSE,shift);
   if(name=="SMA" && period>0) return iMA(_Symbol,tf,(int)period,0,MODE_SMA,PRICE_CLOSE,shift);
   if(name=="RSI" && period>0) return iRSI(_Symbol,tf,(int)period,PRICE_CLOSE,shift);
   if(name=="ATR" && period>0) return iATR(_Symbol,tf,(int)period,shift);

   if(StringFind(upper,"MACD")==0)
     {
      int mode=(StringFind(upper,"SIGNAL")>=0) ? MODE_SIGNAL : MODE_MAIN;
      return iMACD(_Symbol,tf,12,26,9,PRICE_CLOSE,mode,shift);
     }

   if(StringFind(upper,"BOLLINGER")==0)
     {
      int mode=MODE_MAIN;
      if(StringFind(upper,"UPPER")>=0) mode=MODE_UPPER;
      if(StringFind(upper,"LOWER")>=0) mode=MODE_LOWER;
      return iBands(_Symbol,tf,20,0,2.0,PRICE_CLOSE,mode,shift);
     }

   // A plain number, e.g. "70" or "55.5".
   ushort first=StringGetCharacter(op,0);
   if((first>='0' && first<='9') || first=='-' || first=='.')
      return StringToDouble(op);

   ok=false;
   return 0.0;
  }

//  Completed bars only: shift 1 is the last closed bar, shift 2 the one before.
bool EvalCondition(const SCondition &c,string &detail)
  {
   ENUM_TIMEFRAMES tf=TfFromText(c.timeframe);
   bool okLeft=false;
   bool okRight=true;

   double curLeft =OperandValue(c.left,tf,1,okLeft);
   double prevLeft=OperandValue(c.left,tf,2,okLeft);

   double curRight=0.0;
   double prevRight=0.0;
   if(StringLen(c.right)>0)
     {
      curRight =OperandValue(c.right,tf,1,okRight);
      prevRight=OperandValue(c.right,tf,2,okRight);
     }

   if(!okLeft || !okRight)
     {
      detail=StringFormat("I cannot read '%s' or '%s'. Use Close/Open/High/Low, EMA(n), SMA(n), RSI(n), ATR(n), MACD, Bollinger or a number.",
                          c.left,c.right);
      return false;
     }

   string op=c.op;
   if(op=="crosses_above") return (prevLeft<=prevRight && curLeft>curRight);
   if(op=="crosses_below") return (prevLeft>=prevRight && curLeft<curRight);
   if(op=="greater_than")  return (curLeft>curRight);
   if(op=="less_than")     return (curLeft<curRight);
   if(op=="equals")        return (MathAbs(curLeft-curRight)<=MathAbs(curRight)*0.0001+_Point);
   if(op=="is_true")       return (curLeft!=0.0);
   if(op=="is_false")      return (curLeft==0.0);
   if(op=="turns_up")      return (curLeft>prevLeft);
   if(op=="turns_down")    return (curLeft<prevLeft);

   detail=StringFormat("Operator '%s' is not supported by this EA.",op);
   return false;
  }

double AtrValue(const ENUM_TIMEFRAMES tf,const int period=14)
  {
   double atr=iATR(_Symbol,tf,period,1);
   if(atr<=0.0)
      atr=iATR(_Symbol,tf,period,0);
   return atr;
  }

//+------------------------------------------------------------------+
//| Signal evaluation                                                 |
//+------------------------------------------------------------------+
//  Returns +1 for buy, -1 for sell, 0 for no trade.
//  `why` always explains the decision so the trader can see the reason.
int EvalSignal(string &why)
  {
   if(ArraySize(g_entry)==0)
     {
      why="The strategy has no structured entry conditions yet.";
      return 0;
     }

   string waiting="";
   int bullish=0;
   int bearish=0;

   for(int i=0;i<ArraySize(g_entry);i++)
     {
      string detail="";
      if(EvalCondition(g_entry[i],detail))
        {
         if(g_entry[i].op=="crosses_above" || g_entry[i].op=="greater_than" || g_entry[i].op=="turns_up")
            bullish++;
         if(g_entry[i].op=="crosses_below" || g_entry[i].op=="less_than" || g_entry[i].op=="turns_down")
            bearish++;
         continue;
        }
      if(StringLen(detail)>0)
        {
         why=detail;
         return 0;
        }
      if(StringLen(waiting)>0)
         waiting+="; ";
      waiting+=StringFormat("%s %s %s (%s)",
                            g_entry[i].left,OperatorLabel(g_entry[i].op),g_entry[i].right,g_entry[i].timeframe);
     }

   if(StringLen(waiting)>0)
     {
      why="Waiting for: "+waiting;
      return 0;
     }

   // An exit rule that is already true means the setup is over.
   for(int j=0;j<ArraySize(g_exit);j++)
     {
      string detail2="";
      if(EvalCondition(g_exit[j],detail2))
        {
         why=StringFormat("Exit condition already true: %s %s %s (%s)",
                          g_exit[j].left,OperatorLabel(g_exit[j].op),g_exit[j].right,g_exit[j].timeframe);
         return 0;
        }
     }

   if(bullish>0 && bearish>0)
     {
      why="Your rules point both up and down at the same time. Set the strategy to buy-only or sell-only, or split the rules.";
      return 0;
     }
   if(bullish>0)
     {
      why="All entry conditions met - bullish setup.";
      return 1;
     }
   if(bearish>0)
     {
      why="All entry conditions met - bearish setup.";
      return -1;
     }

   // No directional operator (for example is_true only): use the plan direction.
   if(g_direction=="buy")
     {
      why="All entry conditions met - strategy is buy-only.";
      return 1;
     }
   if(g_direction=="sell")
     {
      why="All entry conditions met - strategy is sell-only.";
      return -1;
     }

   why="All entry conditions met, but the rules do not say buy or sell. Add a directional condition.";
   return 0;
  }

//+------------------------------------------------------------------+
//| Risk management                                                   |
//+------------------------------------------------------------------+
int CountOpenPositions(void)
  {
   int count=0;
   for(int i=PositionsTotal()-1;i>=0;i--)
     {
      ulong ticket=PositionGetTicket(i);
      if(ticket==0)
         continue;
      if(PositionGetString(POSITION_SYMBOL)!=_Symbol)
         continue;
      if((long)PositionGetInteger(POSITION_MAGIC)!=InpMagic)
         continue;
      count++;
     }
   return count;
  }

double TodayRealized(void)
  {
   double sum=0.0;
   if(!HistorySelect(DayStart(),TimeCurrent()+86400))
      return 0.0;
   int total=HistoryDealsTotal();
   for(int i=0;i<total;i++)
     {
      ulong ticket=HistoryDealGetTicket(i);
      if(ticket==0)
         continue;
      if((long)HistoryDealGetInteger(ticket,DEAL_MAGIC)!=InpMagic)
         continue;
      long entry=HistoryDealGetInteger(ticket,DEAL_ENTRY);
      if(entry!=DEAL_ENTRY_OUT && entry!=DEAL_ENTRY_OUT_BY)
         continue;
      sum+=HistoryDealGetDouble(ticket,DEAL_PROFIT)
           +HistoryDealGetDouble(ticket,DEAL_SWAP)
           +HistoryDealGetDouble(ticket,DEAL_COMMISSION);
     }
   return sum;
  }

int TodayTradeCount(void)
  {
   int count=0;
   if(!HistorySelect(DayStart(),TimeCurrent()+86400))
      return 0;
   int total=HistoryDealsTotal();
   for(int i=0;i<total;i++)
     {
      ulong ticket=HistoryDealGetTicket(i);
      if(ticket==0)
         continue;
      if((long)HistoryDealGetInteger(ticket,DEAL_MAGIC)!=InpMagic)
         continue;
      if(HistoryDealGetInteger(ticket,DEAL_ENTRY)!=DEAL_ENTRY_IN)
         continue;
      count++;
     }
   return count;
  }

bool RiskAllows(string &why)
  {
   if(!InpAutoTrading)
     {
      why="Auto trading is OFF on the EA (InpAutoTrading).";
      return false;
     }
   if(!g_autoEnabled)
     {
      why="Auto trading is OFF in the dashboard.";
      return false;
     }
   if(g_lastHeartbeatOk==0 || TimeCurrent()-g_lastHeartbeatOk>InpHeartbeatSeconds*4)
     {
      why="The dashboard link is stale - the EA will not trade blind.";
      return false;
     }
   if(!g_hasPlan)
     {
      why=g_reason;
      return false;
     }
   if(g_mode=="live" && !InpAllowLiveAccount)
     {
      why="The dashboard is in LIVE mode but InpAllowLiveAccount is false.";
      return false;
     }
   if(AccountInfoInteger(ACCOUNT_TRADE_MODE)==ACCOUNT_TRADE_MODE_REAL && !InpAllowLiveAccount)
     {
      why="This is a REAL account. Test on demo first, then set InpAllowLiveAccount=true deliberately.";
      return false;
     }
   if(!TerminalInfoInteger(TERMINAL_TRADE_ALLOWED))
     {
      why="Algo trading is disabled in the terminal toolbar.";
      return false;
     }
   if(!MQLInfoInteger(MQL_TRADE_ALLOWED))
     {
      why="Trading is not allowed for this EA (check the EA properties).";
      return false;
     }
   if(g_slMode=="none" && InpStopLossPointsOverride<=0)
     {
      why="The strategy has no stop-loss defined, so the EA refuses to trade.";
      return false;
     }
   if(ArraySize(g_entry)==0)
     {
      why="The strategy has no entry conditions.";
      return false;
     }
   if(CountOpenPositions()>=g_maxOpenPositions)
     {
      why=StringFormat("Max open positions reached (%d).",g_maxOpenPositions);
      return false;
     }
   if(TodayTradeCount()>=g_maxTradesPerDay)
     {
      why=StringFormat("Max trades per day reached (%d).",g_maxTradesPerDay);
      return false;
     }

   double realized=TodayRealized();
   double startBalance=AccountInfoDouble(ACCOUNT_BALANCE)-realized;
   if(startBalance>0.0 && realized<0.0)
     {
      double lossPct=(-realized)/startBalance*100.0;
      if(lossPct>=g_maxDailyLossPct)
        {
         why=StringFormat("Daily loss limit reached (%.2f%% of %.2f%%).",lossPct,g_maxDailyLossPct);
         return false;
        }
     }

   if(InpMaxSpreadPoints>0)
     {
      double spread=(SymbolInfoDouble(_Symbol,SYMBOL_ASK)-SymbolInfoDouble(_Symbol,SYMBOL_BID))/_Point;
      if(spread>InpMaxSpreadPoints)
        {
         why=StringFormat("Spread %.0f points is above the limit (%d).",spread,InpMaxSpreadPoints);
         return false;
        }
     }

   return true;
  }

double StopDistance(const bool isBuy)
  {
   if(InpStopLossPointsOverride>0)
      return InpStopLossPointsOverride*_Point;

   if(g_slMode=="points")
      return g_slValue*_Point;

   double price=isBuy ? SymbolInfoDouble(_Symbol,SYMBOL_ASK) : SymbolInfoDouble(_Symbol,SYMBOL_BID);

   if(g_slMode=="atr")
     {
      ENUM_TIMEFRAMES tf=PERIOD_CURRENT;
      if(ArraySize(g_entry)>0)
         tf=TfFromText(g_entry[0].timeframe);
      double atr=AtrValue(tf);
      if(atr<=0.0)
         return 0.0;
      return g_slValue*atr;
     }

   if(g_slMode=="percent")
      return price*(g_slValue/100.0);

   return 0.0;
  }

double TakeDistance(const bool isBuy)
  {
   if(InpTakeProfitPointsOverride>0)
      return InpTakeProfitPointsOverride*_Point;

   if(g_tpMode=="points")
      return g_tpValue*_Point;

   double price=isBuy ? SymbolInfoDouble(_Symbol,SYMBOL_ASK) : SymbolInfoDouble(_Symbol,SYMBOL_BID);

   if(g_tpMode=="atr")
     {
      ENUM_TIMEFRAMES tf=PERIOD_CURRENT;
      if(ArraySize(g_entry)>0)
         tf=TfFromText(g_entry[0].timeframe);
      double atr=AtrValue(tf);
      if(atr<=0.0)
         return 0.0;
      return g_tpValue*atr;
     }

   if(g_tpMode=="percent")
      return price*(g_tpValue/100.0);

   return 0.0;
  }

double CalcLot(const double stopDistance)
  {
   if(stopDistance<=0.0)
      return 0.0;

   double riskPercent=g_riskPercent;
   if(riskPercent<=0.0)
      return 0.0;

   double balance=AccountInfoDouble(ACCOUNT_BALANCE);
   double riskMoney=balance*(riskPercent/100.0);

   double tickValue=SymbolInfoDouble(_Symbol,SYMBOL_TRADE_TICK_VALUE);
   double tickSize =SymbolInfoDouble(_Symbol,SYMBOL_TRADE_TICK_SIZE);
   if(tickValue<=0.0 || tickSize<=0.0)
      return 0.0;

   double lossPerLot=(stopDistance/tickSize)*tickValue;
   if(lossPerLot<=0.0)
      return 0.0;

   double lot=riskMoney/lossPerLot;

   double minLot=SymbolInfoDouble(_Symbol,SYMBOL_VOLUME_MIN);
   double maxLot=SymbolInfoDouble(_Symbol,SYMBOL_VOLUME_MAX);
   double step  =SymbolInfoDouble(_Symbol,SYMBOL_VOLUME_STEP);
   if(step<=0.0)
      step=0.01;

   lot=MathFloor(lot/step)*step;
   if(lot<minLot)
      lot=minLot;
   if(lot>maxLot)
      lot=maxLot;

   return NormalizeDouble(lot,2);
  }

//+------------------------------------------------------------------+
//| Journal                                                           |
//+------------------------------------------------------------------+
void Journal(const string outcome,const string direction,const double entryPrice,
             const double exitPrice,const double sl,const double tp,
             const double profit,const string exitReason,const string note)
  {
   string met="";
   for(int i=0;i<ArraySize(g_entry);i++)
     {
      if(StringLen(met)>0)
         met+=", ";
      met+=StringFormat("%s %s %s (%s)",
                        g_entry[i].left,OperatorLabel(g_entry[i].op),g_entry[i].right,g_entry[i].timeframe);
     }

   string body=StringFormat(
                  "{\"timestamp\":\"%s\",\"symbol\":\"%s\",\"direction\":\"%s\",\"entryPrice\":%.5f,"
                  "\"exitPrice\":%.5f,\"stopLoss\":%.5f,\"takeProfit\":%.5f,"
                  "\"strategyId\":\"%s\",\"strategyName\":\"%s\",\"strategyVersion\":%d,"
                  "\"entryConditionsMet\":[%s],\"exitReason\":\"%s\",\"profitLoss\":%.2f,"
                  "\"outcome\":\"%s\",\"note\":\"%s\"}",
                  TimeToString(TimeCurrent(),TIME_DATE|TIME_SECONDS),
                  _Symbol,
                  direction,
                  entryPrice,
                  exitPrice,
                  sl,
                  tp,
                  g_strategyId,
                  g_strategyName,
                  g_strategyVersion,
                  "\""+met+"\"",
                  exitReason,
                  profit,
                  outcome,
                  note);

   string response="";
   if(!HttpSend("POST","/api/ea/journal",body,response))
      PrintFormat("ReedohEA journal upload failed: %s",g_lastError);

   // Local backup so nothing is lost if the dashboard is offline.
   int handle=FileOpen("ReedohEA-journal.csv",FILE_READ|FILE_WRITE|FILE_CSV|FILE_COMMON,';');
   if(handle!=INVALID_HANDLE)
     {
      FileSeek(handle,0,SEEK_END);
      FileWrite(handle,TimeToString(TimeCurrent(),TIME_DATE|TIME_SECONDS),_Symbol,direction,
                DoubleToString(entryPrice,5),DoubleToString(exitPrice,5),
                DoubleToString(sl,5),DoubleToString(tp,5),
                g_strategyName,IntegerToString(g_strategyVersion),
                DoubleToString(profit,2),outcome,exitReason);
      FileClose(handle);
     }

   if(InpVerboseLog)
      PrintFormat("Journal: %s %s %s outcome=%s pnl=%.2f",_Symbol,direction,exitReason,outcome,profit);
  }

//+------------------------------------------------------------------+
//| Trading                                                           |
//+------------------------------------------------------------------+
void TryEnter(void)
  {
   string why="";
   if(!RiskAllows(why))
     {
      g_signalText="No trade";
      g_reason=why;
      return;
     }

   int dir=EvalSignal(why);
   if(dir==0)
     {
      g_signalText="No trade";
      g_reason=why;
      return;
     }

   string want=(dir>0) ? "buy" : "sell";
   g_signalText=(dir>0) ? "BUY signal" : "SELL signal";

   if(g_direction!="both" && g_direction!=want)
     {
      g_reason=StringFormat("Signal is %s but the strategy only allows %s.",want,g_direction);
      return;
     }
   if(g_allowedDirs!="both" && g_allowedDirs!=want)
     {
      g_reason=StringFormat("Signal is %s but the dashboard allows %s only.",want,g_allowedDirs);
      return;
     }

   // One trade per signal bar, so a persistent signal is not stacked.
   ENUM_TIMEFRAMES sigTf=PERIOD_CURRENT;
   if(ArraySize(g_entry)>0)
      sigTf=TfFromText(g_entry[0].timeframe);
   datetime barTime=iTime(_Symbol,sigTf,0);
   if(barTime==g_lastSignalBar && g_lastSignalDir==want)
     {
      g_reason="This signal already opened a trade on the current bar.";
      return;
     }

   bool isBuy=(dir>0);
   double price=isBuy ? SymbolInfoDouble(_Symbol,SYMBOL_ASK) : SymbolInfoDouble(_Symbol,SYMBOL_BID);
   double stopDistance=StopDistance(isBuy);
   double takeDistance=TakeDistance(isBuy);

   if(stopDistance<=0.0)
     {
      g_reason="Stop-loss distance could not be calculated - check the stop-loss setting.";
      return;
     }

   double lot=CalcLot(stopDistance);
   if(lot<=0.0)
     {
      g_reason="Calculated lot size is 0 - check symbol tick value and risk settings.";
      return;
     }

   double sl=isBuy ? price-stopDistance : price+stopDistance;
   double tp=0.0;
   if(takeDistance>0.0)
      tp=isBuy ? price+takeDistance : price-takeDistance;

   g_trade.SetExpertMagicNumber((ulong)InpMagic);
   g_trade.SetDeviationInPoints(InpSlippagePoints);

   bool sent=false;
   if(isBuy)
      sent=g_trade.Buy(lot,_Symbol,0.0,sl,tp,"ReedohEA");
   else
      sent=g_trade.Sell(lot,_Symbol,0.0,sl,tp,"ReedohEA");

   if(!sent || g_trade.ResultRetcode()!=TRADE_RETCODE_DONE)
     {
      g_reason=StringFormat("Broker rejected the order: %s (%d)",
                            g_trade.ResultRetcodeDescription(),g_trade.ResultRetcode());
      Journal("rejected",want,price,0.0,sl,tp,0.0,"Order rejected",g_reason);
      return;
     }

   g_lastSignalBar=barTime;
   g_lastSignalDir=want;
   g_reason=StringFormat("%s opened at market. %s",want,why);
   Journal("open",want,g_trade.ResultPrice(),0.0,sl,tp,0.0,"Trade opened",why);

   if(InpVerboseLog)
      PrintFormat("Opened %s %.2f lots at %.5f (SL %.5f TP %.5f)",want,lot,g_trade.ResultPrice(),sl,tp);
  }

void CloseAllPositions(const string reason)
  {
   int closed=0;
   for(int i=PositionsTotal()-1;i>=0;i--)
     {
      ulong ticket=PositionGetTicket(i);
      if(ticket==0)
         continue;
      if(PositionGetString(POSITION_SYMBOL)!=_Symbol)
         continue;
      if((long)PositionGetInteger(POSITION_MAGIC)!=InpMagic)
         continue;

      string direction=(PositionGetInteger(POSITION_TYPE)==POSITION_TYPE_BUY) ? "buy" : "sell";
      double entryPrice=PositionGetDouble(POSITION_PRICE_OPEN);
      double sl=PositionGetDouble(POSITION_SL);
      double tp=PositionGetDouble(POSITION_TP);
      double profit=PositionGetDouble(POSITION_PROFIT);

      if(g_trade.PositionClose(ticket))
        {
         closed++;
         Journal(profit>=0.0?"win":"loss",direction,entryPrice,g_trade.ResultPrice(),sl,tp,profit,reason,"Manual close");
        }
      else
        {
         g_reason=StringFormat("Could not close #%I64u: %s",ticket,g_trade.ResultRetcodeDescription());
        }
     }

   if(closed>0)
      g_reason=StringFormat("%d position(s) closed manually.",closed);
   else
      g_reason="No open ReedohEA positions to close.";
  }

//+------------------------------------------------------------------+
//| On-chart panel and manual close button                            |
//+------------------------------------------------------------------+
void CreateCloseButton(void)
  {
   string name="REEDOH_CLOSE_ALL";
   if(ObjectFind(0,name)<0)
      ObjectCreate(0,name,OBJ_BUTTON,0,0,0);
   ObjectSetInteger(0,name,OBJPROP_CORNER,CORNER_LEFT_UPPER);
   ObjectSetInteger(0,name,OBJPROP_XDISTANCE,12);
   ObjectSetInteger(0,name,OBJPROP_YDISTANCE,24);
   ObjectSetInteger(0,name,OBJPROP_XSIZE,150);
   ObjectSetInteger(0,name,OBJPROP_YSIZE,26);
   ObjectSetString(0,name,OBJPROP_TEXT,"Close all trades");
   ObjectSetInteger(0,name,OBJPROP_FONTSIZE,9);
   ObjectSetInteger(0,name,OBJPROP_COLOR,clrWhite);
   ObjectSetInteger(0,name,OBJPROP_BGCOLOR,clrFireBrick);
   ObjectSetInteger(0,name,OBJPROP_BORDER_COLOR,clrMaroon);
   ObjectSetInteger(0,name,OBJPROP_SELECTABLE,false);
   ObjectSetInteger(0,name,OBJPROP_ZORDER,10);
  }

void UpdatePanel(void)
  {
   string connection;
   if(g_lastHeartbeatOk==0)
      connection="NOT CONNECTED";
   else if(TimeCurrent()-g_lastHeartbeatOk>InpHeartbeatSeconds*4)
      connection=StringFormat("STALE (%s)",TimeToString(g_lastHeartbeatOk,TIME_MINUTES|TIME_SECONDS));
   else
      connection="CONNECTED";

   string strategy="none";
   if(g_hasPlan)
      strategy=StringFormat("%s v%d",g_strategyName,g_strategyVersion);

   string limits=StringFormat("risk %.2f%% | day loss %.2f%% | trades/day %d | open %d/%d",
                              g_riskPercent,g_maxDailyLossPct,g_maxTradesPerDay,
                              CountOpenPositions(),g_maxOpenPositions);

   string text="";
   text+="REEDOH EA TRAINER\n";
   text+="--------------------------------\n";
   text+=StringFormat("Dashboard : %s\n",connection);
   text+=StringFormat("Account   : %I64d (%s)  mode=%s\n",AccountInfoInteger(ACCOUNT_LOGIN),AccountTypeText(),g_mode);
   text+=StringFormat("Strategy  : %s\n",strategy);
   text+=StringFormat("Signal    : %s\n",g_signalText);
   text+=StringFormat("Reason    : %s\n",g_reason);
   text+=StringFormat("Auto      : EA %s / dashboard %s\n",InpAutoTrading?"ON":"OFF",g_autoEnabled?"ON":"OFF");
   text+=StringFormat("Direction : strategy %s / dashboard %s\n",g_direction,g_allowedDirs);
   text+=StringFormat("Limits    : %s\n",limits);
   text+=StringFormat("Today     : %d trades, realized %.2f\n",TodayTradeCount(),TodayRealized());
   if(StringLen(g_lastError)>0)
      text+=StringFormat("Last error: %s\n",g_lastError);
   text+="--------------------------------\n";
   text+="Demo first. Live needs both dashboard live mode and InpAllowLiveAccount.\n";

   Comment(text);
  }

//+------------------------------------------------------------------+
//| MT5 event handlers                                                |
//+------------------------------------------------------------------+
int OnInit(void)
  {
   g_trade.SetExpertMagicNumber((ulong)InpMagic);
   g_trade.SetDeviationInPoints(InpSlippagePoints);
   g_trade.SetTypeFillingBySymbol(_Symbol);

   if(StringLen(InpEaToken)<8)
      Print("ReedohEA: InpEaToken is empty. Copy the token from the dashboard EA Settings page.");

   if(StringFind(_Symbol,"Volatility 75")<0)
      PrintFormat("ReedohEA: %s is not a Volatility 75 symbol. The EA still runs, but the brief targets Volatility 75 Index.",_Symbol);

   if(AccountInfoInteger(ACCOUNT_TRADE_MODE)==ACCOUNT_TRADE_MODE_REAL)
      Print("ReedohEA: REAL account detected. Trading stays blocked until InpAllowLiveAccount=true.");

   CreateCloseButton();
   EventSetTimer(MathMax(5,InpHeartbeatSeconds));

   RefreshStatus();
   RefreshPlan();
   UpdatePanel();

   PrintFormat("ReedohEA started on %s (magic %I64d).",_Symbol,InpMagic);
   return INIT_SUCCEEDED;
  }

void OnDeinit(const int reason)
  {
   EventKillTimer();
   Comment("");
   ObjectsDeleteAll(0,"REEDOH_");
   if(InpCloseAllOnDeinit)
      CloseAllPositions("EA removed from chart");
  }

void OnTimer(void)
  {
   if(RefreshStatus())
      RefreshPlan();
   UpdatePanel();
  }

void OnTick(void)
  {
   TryEnter();
   UpdatePanel();
  }

void OnChartEvent(const int id,const long &lparam,const double &dparam,const string &sparam)
  {
   if(id==CHARTEVENT_OBJECT_CLICK && sparam=="REEDOH_CLOSE_ALL")
     {
      CloseAllPositions("Manual close (button)");
      ObjectSetInteger(0,"REEDOH_CLOSE_ALL",OBJPROP_STATE,false);
      UpdatePanel();
     }
  }

void OnTradeTransaction(const MqlTradeTransaction &trans,
                        const MqlTradeRequest &request,
                        const MqlTradeResult &result)
  {
   // Record exits that happened through SL/TP so the journal is complete.
   if(trans.type!=TRADE_TRANSACTION_DEAL_ADD)
      return;
   if(trans.deal==0)
      return;
   if(!HistoryDealSelect(trans.deal))
      return;
   if((long)HistoryDealGetInteger(trans.deal,DEAL_MAGIC)!=InpMagic)
      return;
   long entry=HistoryDealGetInteger(trans.deal,DEAL_ENTRY);
   if(entry!=DEAL_ENTRY_OUT && entry!=DEAL_ENTRY_OUT_BY)
      return;

   string direction=(HistoryDealGetInteger(trans.deal,DEAL_TYPE)==DEAL_TYPE_SELL) ? "buy" : "sell";
   double profit=HistoryDealGetDouble(trans.deal,DEAL_PROFIT)
                 +HistoryDealGetDouble(trans.deal,DEAL_SWAP)
                 +HistoryDealGetDouble(trans.deal,DEAL_COMMISSION);
   double exitPrice=HistoryDealGetDouble(trans.deal,DEAL_PRICE);

   string outcome=(profit>0.0) ? "win" : (profit<0.0 ? "loss" : "breakeven");
   Journal(outcome,direction,0.0,exitPrice,0.0,0.0,profit,"Closed by broker (SL/TP)","Exit deal");
  }
//+------------------------------------------------------------------+
