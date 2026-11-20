// Probabilistic Counter

mdp

// number of bits in the counter
const int kbits;

// probability of modifying the counter
const double m;

// defense parameter
const double p;

// selectors for the initial state
const bool Itaken;
const int Istate;


const int n = pow(2, kbits - 1);

module counter
    taken: bool init Itaken;
    state: [0 .. n-1] init Istate; // state = 0 stands for the strong version

    // strong taken state
    [NT] taken & state = 0 -> m*(1-p) : (state' = 1) + (1 - m*(1-p)) : true;
    [T] taken & state = 0 -> m*p : (state' = 1) + (1 - m*p) : true;

   // weak intermediate taken states
   [NT] taken & state > 0 & state < n-1 -> m : (state' = state+1) + (1-m) : true;
   [T] taken & state > 0 & state < n-1 -> m : (state' = state-1) + (1-m) : true;

   // weak taken last state
   [NT] taken & state = n-1 -> m : (state' = 0) & (taken' = false) + (1-m) : true;
   [T] taken & state = n-1 -> m : (state' = state-1) + (1-m) : true;

   // strong nontaken state
   [NT] !taken & state = 0 -> m*p : (state' = 1) + (1 - m*p) : true;
   [T] !taken & state = 0 -> m*(1-p) : (state' = 1) + (1 - m*(1-p)) : true;

   // weak nontaken intermediate states
   [NT] !taken & state > 0 & state < n-1 -> m : (state' = state - 1) + (1-m) : true;
   [T] !taken & state > 0 & state < n-1 -> m : (state' = state + 1) + (1-m) : true;

   // weak nontaken last state
   [NT] !taken & state = n-1 -> m : (state' = state - 1) + (1-m) : true;
   [T] !taken & state = n-1 -> m : (state' = 0) & (taken' = true) + (1-m) : true;
endmodule
